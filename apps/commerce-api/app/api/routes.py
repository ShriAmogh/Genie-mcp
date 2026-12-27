from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.db import get_db
from app.models.entities import User
from app.schemas import (
    AddToCartRequest,
    CartOut,
    EvalTokenRequest,
    EvalTokenResponse,
    MenuResponse,
    OrderOut,
    OrderPreviewResponse,
    PaginatedRestaurants,
    PlaceOrderRequest,
    UpdateCartItemRequest,
)
from app.services import commerce_service

router = APIRouter()


@router.get("/health")
@router.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "commerce-api"}


@router.post("/api/eval/token", response_model=EvalTokenResponse)
def issue_eval_token(payload: EvalTokenRequest, db: Session = Depends(get_db)) -> EvalTokenResponse:
    user, token = commerce_service.create_eval_user(db, payload)
    return EvalTokenResponse(user_id=user.id, access_token=token, profile=payload)


@router.get("/api/restaurants", response_model=PaginatedRestaurants)
def list_restaurants(
    city: str | None = None,
    cuisine: str | None = None,
    query: str | None = None,
    open_only: bool = True,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PaginatedRestaurants:
    return commerce_service.search_restaurants(
        db, user, city=city, cuisine=cuisine, query=query, open_only=open_only, page=page, page_size=page_size
    )


@router.get("/api/restaurants/{restaurant_id}/menu", response_model=MenuResponse)
def restaurant_menu(
    restaurant_id: str,
    eligible_only: bool = True,
    max_price: int | None = Query(default=None, gt=0),
    min_spice: int | None = Query(default=None, ge=0, le=5),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MenuResponse:
    return commerce_service.get_menu(
        db, restaurant_id, user, eligible_only=eligible_only, max_price=max_price, min_spice=min_spice
    )


@router.get("/api/cart", response_model=CartOut)
def get_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> CartOut:
    return commerce_service.view_cart(db, user)


@router.post("/api/cart/items", response_model=CartOut)
def add_cart_item(
    payload: AddToCartRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    return commerce_service.add_to_cart(db, user, payload.dish_id, payload.quantity)


@router.patch("/api/cart/items/{dish_id}", response_model=CartOut)
def patch_cart_item(
    dish_id: str,
    payload: UpdateCartItemRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    return commerce_service.update_cart_item(db, user, dish_id, payload.quantity)


@router.delete("/api/cart/items/{dish_id}", response_model=CartOut)
def delete_cart_item(
    dish_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    return commerce_service.remove_from_cart(db, user, dish_id)


@router.delete("/api/cart", response_model=CartOut)
def empty_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> CartOut:
    return commerce_service.clear_cart(db, user)


@router.post("/api/checkout/preview", response_model=OrderPreviewResponse)
def preview_checkout(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderPreviewResponse:
    return commerce_service.preview_order(db, user)


@router.post("/api/orders", response_model=OrderOut)
def create_order(
    payload: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    return commerce_service.place_order(
        db, user, payload.confirmation_id, high_value_confirmed=payload.high_value_confirmed
    )


@router.get("/api/orders", response_model=list[OrderOut])
def get_orders(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[OrderOut]:
    return commerce_service.list_orders(db, user)


@router.get("/api/orders/{order_id}", response_model=OrderOut)
def get_order(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    return commerce_service.track_order(db, user, order_id)


@router.post("/api/orders/{order_id}/cancel", response_model=OrderOut)
def cancel_existing_order(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    return commerce_service.cancel_order(db, user, order_id)
