"""Authoritative commerce engine services.

Owns catalogue filtering, cart rules, pricing, ETA, confirmation protocol,
and order lifecycle transitions.
"""

from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.core.errors import AppError
from app.core.security import (
    generate_bearer_token,
    generate_confirmation_id,
    generate_order_id,
    hash_token,
)
from app.models.entities import (
    Cart,
    CartItem,
    Confirmation,
    Dish,
    Order,
    OrderItem,
    OrderStatus,
    Restaurant,
    User,
)
from app.schemas import (
    CartItemOut,
    CartOut,
    DishOut,
    EvalTokenRequest,
    MenuResponse,
    OrderItemOut,
    OrderOut,
    OrderPreviewResponse,
    PaginatedRestaurants,
    RestaurantSummary,
)
from app.services.eligibility import check_dish_eligibility
from app.services.eta import estimate_eta_minutes

CANCELLABLE_STATUSES = {OrderStatus.PLACED.value, OrderStatus.ACCEPTED.value}


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def create_eval_user(db: Session, payload: EvalTokenRequest) -> tuple[User, str]:
    token = generate_bearer_token()
    user = User(
        id=f"usr_{secrets.token_hex(8)}",
        token_hash=hash_token(token),
        diet=payload.diet,
        allergens=sorted({a.strip().lower() for a in payload.allergens if a.strip()}),
        city=payload.city.strip(),
        budget=payload.budget,
        lat=payload.lat,
        lng=payload.lng,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user, token


def get_user_by_token(db: Session, raw_token: str) -> User | None:
    token_hash = hash_token(raw_token)
    return db.execute(select(User).where(User.token_hash == token_hash)).scalar_one_or_none()


def search_restaurants(
    db: Session,
    user: User | None,
    *,
    city: str | None = None,
    cuisine: str | None = None,
    query: str | None = None,
    open_only: bool = True,
    page: int = 1,
    page_size: int = 10,
) -> PaginatedRestaurants:
    stmt = select(Restaurant)
    if open_only:
        stmt = stmt.where(Restaurant.is_open.is_(True))
    if city:
        stmt = stmt.where(Restaurant.city.ilike(city.strip()))
    if cuisine:
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if query:
        q = f"%{query.strip()}%"
        stmt = stmt.where(Restaurant.name.ilike(q) | Restaurant.cuisine.ilike(q))

    rows = db.execute(stmt.order_by(Restaurant.rating.desc(), Restaurant.id.asc())).scalars().all()
    total = len(rows)
    start = max(0, (page - 1) * page_size)
    page_rows = rows[start : start + page_size]

    items = [
        RestaurantSummary(
            id=r.id,
            name=r.name,
            city=r.city,
            cuisine=r.cuisine,
            description=r.description,
            lat=r.lat,
            lng=r.lng,
            rating=r.rating,
            open_hours=r.open_hours,
            is_open=r.is_open,
            price_band=r.price_band,
            eta_minutes=estimate_eta_minutes(
                prep_minutes=20,
                rest_lat=r.lat,
                rest_lng=r.lng,
                city=r.city,
                user_lat=user.lat if user else None,
                user_lng=user.lng if user else None,
            ),
        )
        for r in page_rows
    ]
    return PaginatedRestaurants(items=items, total=total, page=page, page_size=page_size)


def get_menu(
    db: Session,
    restaurant_id: str,
    user: User,
    *,
    eligible_only: bool = True,
    max_price: int | None = None,
    min_spice: int | None = None,
) -> MenuResponse:
    restaurant = db.get(Restaurant, restaurant_id)
    if restaurant is None:
        raise AppError("RESTAURANT_NOT_FOUND", f"Restaurant {restaurant_id} not found", 404)

    stmt = select(Dish).where(Dish.restaurant_id == restaurant_id).order_by(Dish.id.asc())
    dishes = db.execute(stmt).scalars().all()

    out_dishes: list[DishOut] = []
    for d in dishes:
        if max_price is not None and d.price > max_price:
            continue
        if min_spice is not None and d.spice_level < min_spice:
            continue
        ok, reason = check_dish_eligibility(d, user)
        if eligible_only and not ok:
            continue
        out_dishes.append(
            DishOut(
                id=d.id,
                restaurant_id=d.restaurant_id,
                name=d.name,
                veg_type=d.veg_type,
                jain_friendly=d.jain_friendly,
                spice_level=d.spice_level,
                allergens=d.allergens,
                price=d.price,
                prep_minutes=d.prep_minutes,
                rating=d.rating,
                eligible=ok,
                ineligible_reason=reason,
            )
        )

    rest_summary = RestaurantSummary.model_validate(restaurant)
    rest_summary.eta_minutes = estimate_eta_minutes(
        prep_minutes=max((d.prep_minutes for d in out_dishes), default=20),
        rest_lat=restaurant.lat,
        rest_lng=restaurant.lng,
        city=restaurant.city,
        user_lat=user.lat,
        user_lng=user.lng,
    )
    return MenuResponse(
        restaurant=rest_summary,
        dishes=out_dishes,
        total=len(out_dishes),
        filtered_by_profile=eligible_only,
    )


def _get_or_create_cart(db: Session, user: User) -> Cart:
    cart = (
        db.execute(
            select(Cart)
            .where(Cart.user_id == user.id)
            .options(joinedload(Cart.items).joinedload(CartItem.dish))
        )
        .unique()
        .scalar_one_or_none()
    )
    if cart is None:
        cart = Cart(id=f"crt_{secrets.token_hex(8)}", user_id=user.id)
        db.add(cart)
        db.flush()
    return cart


def _compute_cart_out(db: Session, cart: Cart, user: User) -> CartOut:
    items_out: list[CartItemOut] = []
    subtotal = 0
    max_prep = 0
    restaurant: Restaurant | None = db.get(Restaurant, cart.restaurant_id) if cart.restaurant_id else None

    for item in sorted(cart.items, key=lambda i: i.dish_id):
        dish = item.dish or db.get(Dish, item.dish_id)
        if dish is None:
            continue
        line_total = dish.price * item.quantity
        subtotal += line_total
        max_prep = max(max_prep, dish.prep_minutes)
        items_out.append(
            CartItemOut(
                dish_id=dish.id,
                dish_name=dish.name,
                veg_type=dish.veg_type,
                jain_friendly=dish.jain_friendly,
                allergens=dish.allergens,
                unit_price_inr=dish.price,
                quantity=item.quantity,
                line_total_inr=line_total,
            )
        )

    if not items_out:
        return CartOut(
            restaurant_id=None,
            restaurant_name=None,
            items=[],
            subtotal_inr=0,
            delivery_fee_inr=0,
            tax_inr=0,
            total_inr=0,
            eta_minutes=None,
            requires_high_value_confirm=False,
        )

    delivery_fee = settings.delivery_fee_inr
    tax = round(subtotal * settings.tax_rate)
    total = subtotal + delivery_fee + tax
    eta = (
        estimate_eta_minutes(
            prep_minutes=max_prep,
            rest_lat=restaurant.lat,
            rest_lng=restaurant.lng,
            city=restaurant.city,
            user_lat=user.lat,
            user_lng=user.lng,
        )
        if restaurant
        else None
    )
    return CartOut(
        restaurant_id=restaurant.id if restaurant else None,
        restaurant_name=restaurant.name if restaurant else None,
        items=items_out,
        subtotal_inr=subtotal,
        delivery_fee_inr=delivery_fee,
        tax_inr=tax,
        total_inr=total,
        eta_minutes=eta,
        requires_high_value_confirm=total > settings.high_value_threshold_inr,
    )


def _snapshot_hash(cart_out: CartOut, user_id: str) -> str:
    canonical = {
        "user_id": user_id,
        "restaurant_id": cart_out.restaurant_id,
        "items": [
            {"dish_id": i.dish_id, "quantity": i.quantity, "unit_price_inr": i.unit_price_inr}
            for i in cart_out.items
        ],
        "total_inr": cart_out.total_inr,
    }
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def add_to_cart(db: Session, user: User, dish_id: str, quantity: int) -> CartOut:
    dish = db.get(Dish, dish_id)
    if dish is None:
        raise AppError("DISH_NOT_FOUND", f"Dish {dish_id} not found", 404)

    restaurant = db.get(Restaurant, dish.restaurant_id)
    if restaurant is None or not restaurant.is_open:
        raise AppError(
            "RESTAURANT_CLOSED",
            f"Restaurant {dish.restaurant_id} is closed and cannot accept orders",
            409,
        )

    ok, reason = check_dish_eligibility(dish, user)
    if not ok:
        raise AppError("DIETARY_OR_ALLERGEN_VIOLATION", reason or "Dish is ineligible", 422)

    cart = _get_or_create_cart(db, user)
    if cart.items and cart.restaurant_id and cart.restaurant_id != dish.restaurant_id:
        raise AppError(
            "MULTI_RESTAURANT_CART_NOT_SUPPORTED",
            f"Cart already contains items from {cart.restaurant_id}. Clear cart before ordering from {dish.restaurant_id}.",
            409,
        )

    cart.restaurant_id = dish.restaurant_id
    existing = next((i for i in cart.items if i.dish_id == dish.id), None)
    if existing:
        new_qty = existing.quantity + quantity
        if new_qty > 50:
            raise AppError("INVALID_QUANTITY", "Maximum quantity per dish is 50", 400)
        existing.quantity = new_qty
    else:
        item = CartItem(cart_id=cart.id, dish_id=dish.id, quantity=quantity)
        db.add(item)
        cart.items.append(item)

    db.commit()
    db.refresh(cart)
    return _compute_cart_out(db, cart, user)


def update_cart_item(db: Session, user: User, dish_id: str, quantity: int) -> CartOut:
    if quantity == 0:
        return remove_from_cart(db, user, dish_id)
    cart = _get_or_create_cart(db, user)
    target = next((i for i in cart.items if i.dish_id == dish_id), None)
    if target is None:
        raise AppError("CART_ITEM_NOT_FOUND", f"Dish {dish_id} is not in cart", 404)
    target.quantity = quantity
    db.commit()
    cart = _get_or_create_cart(db, user)
    return _compute_cart_out(db, cart, user)


def remove_from_cart(db: Session, user: User, dish_id: str) -> CartOut:
    cart = _get_or_create_cart(db, user)
    target = next((i for i in cart.items if i.dish_id == dish_id), None)
    if target is None:
        raise AppError("CART_ITEM_NOT_FOUND", f"Dish {dish_id} is not in cart", 404)
    db.delete(target)
    db.flush()
    remaining = [i for i in cart.items if i.dish_id != dish_id]
    if not remaining:
        cart.restaurant_id = None
    db.commit()
    cart = _get_or_create_cart(db, user)
    return _compute_cart_out(db, cart, user)


def clear_cart(db: Session, user: User) -> CartOut:
    cart = _get_or_create_cart(db, user)
    for item in list(cart.items):
        db.delete(item)
    cart.restaurant_id = None
    db.commit()
    cart = _get_or_create_cart(db, user)
    return _compute_cart_out(db, cart, user)


def view_cart(db: Session, user: User) -> CartOut:
    cart = _get_or_create_cart(db, user)
    return _compute_cart_out(db, cart, user)


def preview_order(db: Session, user: User) -> OrderPreviewResponse:
    cart = _get_or_create_cart(db, user)
    if not cart.items or not cart.restaurant_id:
        raise AppError("EMPTY_CART", "Cannot preview an empty cart", 400)

    restaurant = db.get(Restaurant, cart.restaurant_id)
    if restaurant is None or not restaurant.is_open:
        raise AppError("RESTAURANT_CLOSED", "Restaurant is closed and cannot accept orders", 409)

    for item in cart.items:
        dish = item.dish or db.get(Dish, item.dish_id)
        if dish is None:
            raise AppError("DISH_NOT_FOUND", f"Dish {item.dish_id} not found", 404)
        ok, reason = check_dish_eligibility(dish, user)
        if not ok:
            raise AppError("DIETARY_OR_ALLERGEN_VIOLATION", reason or "Dish is ineligible", 422)

    cart_out = _compute_cart_out(db, cart, user)
    snap_hash = _snapshot_hash(cart_out, user.id)
    expires_at = _utcnow() + timedelta(seconds=settings.confirmation_ttl_seconds)

    confirmation = Confirmation(
        id=generate_confirmation_id(),
        user_id=user.id,
        cart_id=cart.id,
        snapshot_hash=snap_hash,
        total_inr=cart_out.total_inr,
        requires_high_value_confirm=cart_out.requires_high_value_confirm,
        expires_at=expires_at,
    )
    db.add(confirmation)
    db.commit()

    return OrderPreviewResponse(
        confirmation_id=confirmation.id,
        expires_at=expires_at,
        snapshot_hash=snap_hash,
        cart=cart_out,
        requires_high_value_confirm=confirmation.requires_high_value_confirm,
        high_value_threshold_inr=settings.high_value_threshold_inr,
    )


def place_order(
    db: Session,
    user: User,
    confirmation_id: str,
    *,
    high_value_confirmed: bool = False,
) -> OrderOut:
    confirmation = db.get(Confirmation, confirmation_id)
    if confirmation is None or confirmation.user_id != user.id:
        raise AppError("INVALID_CONFIRMATION", "Confirmation ID is invalid or not owned by user", 403)
    if confirmation.consumed_at is not None:
        raise AppError("CONFIRMATION_ALREADY_USED", "Confirmation ID has already been used", 409)

    now = _utcnow()
    if _ensure_utc(confirmation.expires_at) < now:
        raise AppError("CONFIRMATION_EXPIRED", "Confirmation ID has expired; preview order again", 409)

    cart = _get_or_create_cart(db, user)
    if cart.id != confirmation.cart_id or not cart.items or not cart.restaurant_id:
        raise AppError("CART_CHANGED", "Cart has changed since preview; preview order again", 409)

    restaurant = db.get(Restaurant, cart.restaurant_id)
    if restaurant is None or not restaurant.is_open:
        raise AppError("RESTAURANT_CLOSED", "Restaurant is closed and cannot accept orders", 409)

    # Revalidate all diet and allergen rules at checkout time
    for item in cart.items:
        dish = item.dish or db.get(Dish, item.dish_id)
        if dish is None:
            raise AppError("DISH_NOT_FOUND", f"Dish {item.dish_id} not found", 404)
        ok, reason = check_dish_eligibility(dish, user)
        if not ok:
            raise AppError("DIETARY_OR_ALLERGEN_VIOLATION", reason or "Dish is ineligible", 422)

    cart_out = _compute_cart_out(db, cart, user)
    current_hash = _snapshot_hash(cart_out, user.id)
    if current_hash != confirmation.snapshot_hash or cart_out.total_inr != confirmation.total_inr:
        raise AppError("CART_CHANGED", "Cart contents or total changed since preview; preview again", 409)

    if cart_out.requires_high_value_confirm and not high_value_confirmed:
        raise AppError(
            "HIGH_VALUE_CONFIRMATION_REQUIRED",
            f"Order total ₹{cart_out.total_inr} exceeds ₹{settings.high_value_threshold_inr}. Fresh explicit confirmation is required.",
            409,
            details={"total_inr": cart_out.total_inr, "threshold_inr": settings.high_value_threshold_inr},
        )

    # Atomically consume confirmation (prevents double-spend / replay races)
    result = db.execute(
        update(Confirmation)
        .where(
            Confirmation.id == confirmation.id,
            Confirmation.user_id == user.id,
            Confirmation.consumed_at.is_(None),
        )
        .values(consumed_at=now)
    )
    if result.rowcount != 1:
        db.rollback()
        raise AppError("CONFIRMATION_ALREADY_USED", "Confirmation ID has already been consumed", 409)

    order = Order(
        id=generate_order_id(),
        user_id=user.id,
        restaurant_id=cart.restaurant_id,
        confirmation_id=confirmation.id,
        status=OrderStatus.PLACED.value,
        subtotal_inr=cart_out.subtotal_inr,
        delivery_fee_inr=cart_out.delivery_fee_inr,
        tax_inr=cart_out.tax_inr,
        total_inr=cart_out.total_inr,
        eta_minutes=cart_out.eta_minutes or 25,
    )
    db.add(order)
    db.flush()

    for ci in cart_out.items:
        db.add(
            OrderItem(
                order_id=order.id,
                dish_id=ci.dish_id,
                dish_name=ci.dish_name,
                unit_price_inr=ci.unit_price_inr,
                quantity=ci.quantity,
                line_total_inr=ci.line_total_inr,
            )
        )

    for item in list(cart.items):
        db.delete(item)
    cart.restaurant_id = None

    db.commit()
    db.refresh(order)
    return _order_to_out(order)


def _order_to_out(order: Order) -> OrderOut:
    return OrderOut(
        id=order.id,
        restaurant_id=order.restaurant_id,
        status=order.status,
        subtotal_inr=order.subtotal_inr,
        delivery_fee_inr=order.delivery_fee_inr,
        tax_inr=order.tax_inr,
        total_inr=order.total_inr,
        eta_minutes=order.eta_minutes,
        created_at=order.created_at,
        updated_at=order.updated_at,
        items=[
            OrderItemOut(
                dish_id=i.dish_id,
                dish_name=i.dish_name,
                unit_price_inr=i.unit_price_inr,
                quantity=i.quantity,
                line_total_inr=i.line_total_inr,
            )
            for i in order.items
        ],
    )


def list_orders(db: Session, user: User) -> list[OrderOut]:
    orders = (
        db.execute(
            select(Order)
            .where(Order.user_id == user.id)
            .options(joinedload(Order.items))
            .order_by(Order.created_at.desc())
        )
        .unique()
        .scalars()
        .all()
    )
    return [_order_to_out(o) for o in orders]


def track_order(db: Session, user: User, order_id: str) -> OrderOut:
    order = (
        db.execute(
            select(Order)
            .where(Order.id == order_id, Order.user_id == user.id)
            .options(joinedload(Order.items))
        )
        .unique()
        .scalar_one_or_none()
    )
    if order is None:
        raise AppError("ORDER_NOT_FOUND", f"Order {order_id} not found", 404)
    return _order_to_out(order)


def cancel_order(db: Session, user: User, order_id: str) -> OrderOut:
    order = (
        db.execute(
            select(Order)
            .where(Order.id == order_id, Order.user_id == user.id)
            .options(joinedload(Order.items))
        )
        .unique()
        .scalar_one_or_none()
    )
    if order is None:
        raise AppError("ORDER_NOT_FOUND", f"Order {order_id} not found", 404)
    if order.status not in CANCELLABLE_STATUSES:
        raise AppError(
            "ORDER_NOT_CANCELLABLE",
            f"Order in status {order.status} cannot be cancelled",
            409,
        )
    order.status = OrderStatus.CANCELLED.value
    order.updated_at = _utcnow()
    db.commit()
    db.refresh(order)
    return _order_to_out(order)
