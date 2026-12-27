from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DietType(str, Enum):
    VEG = "veg"
    EGGETARIAN = "eggetarian"
    NONVEG = "nonveg"
    JAIN = "jain"


class VegType(str, Enum):
    VEG = "veg"
    EGG = "egg"
    NONVEG = "nonveg"


class OrderStatus(str, Enum):
    PLACED = "PLACED"
    ACCEPTED = "ACCEPTED"
    PREPARING = "PREPARING"
    OUT_FOR_DELIVERY = "OUT_FOR_DELIVERY"
    DELIVERED = "DELIVERED"
    CANCELLED = "CANCELLED"


class Restaurant(Base):
    __tablename__ = "restaurants"

    id: Mapped[str] = mapped_column(String(16), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    city: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    cuisine: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    rating: Mapped[float] = mapped_column(Float, nullable=False)
    open_hours: Mapped[str] = mapped_column(String(32), nullable=False)
    is_open: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, index=True)
    price_band: Mapped[int] = mapped_column(Integer, nullable=False)

    dishes: Mapped[list[Dish]] = relationship(back_populates="restaurant")

    __table_args__ = (
        CheckConstraint("rating >= 0 AND rating <= 5", name="ck_restaurant_rating"),
        CheckConstraint("price_band >= 1 AND price_band <= 4", name="ck_restaurant_price_band"),
        CheckConstraint("lat >= -90 AND lat <= 90", name="ck_restaurant_lat"),
        CheckConstraint("lng >= -180 AND lng <= 180", name="ck_restaurant_lng"),
    )


class Dish(Base):
    __tablename__ = "dishes"

    id: Mapped[str] = mapped_column(String(16), primary_key=True)
    restaurant_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    veg_type: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    jain_friendly: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, index=True)
    spice_level: Mapped[int] = mapped_column(Integer, nullable=False)
    allergens: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    price: Mapped[int] = mapped_column(Integer, nullable=False)
    prep_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    rating: Mapped[float] = mapped_column(Float, nullable=False)

    restaurant: Mapped[Restaurant] = relationship(back_populates="dishes")

    __table_args__ = (
        CheckConstraint("veg_type IN ('veg', 'egg', 'nonveg')", name="ck_dish_veg_type"),
        CheckConstraint("spice_level >= 0 AND spice_level <= 5", name="ck_dish_spice_level"),
        CheckConstraint("price > 0", name="ck_dish_price_positive"),
        CheckConstraint("prep_minutes > 0", name="ck_dish_prep_positive"),
        CheckConstraint("rating >= 0 AND rating <= 5", name="ck_dish_rating"),
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    diet: Mapped[str] = mapped_column(String(20), nullable=False, default=DietType.NONVEG.value)
    allergens: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    city: Mapped[str] = mapped_column(String(80), nullable=False, default="Bengaluru")
    budget: Mapped[int | None] = mapped_column(Integer, nullable=True)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class Cart(Base):
    __tablename__ = "carts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False, index=True
    )
    restaurant_id: Mapped[str | None] = mapped_column(
        String(16), ForeignKey("restaurants.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    items: Mapped[list[CartItem]] = relationship(
        back_populates="cart", cascade="all, delete-orphan", order_by="CartItem.dish_id"
    )


class CartItem(Base):
    __tablename__ = "cart_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    cart_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("carts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    dish_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("dishes.id", ondelete="RESTRICT"), nullable=False
    )
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)

    cart: Mapped[Cart] = relationship(back_populates="items")
    dish: Mapped[Dish] = relationship()

    __table_args__ = (
        UniqueConstraint("cart_id", "dish_id", name="uq_cart_dish"),
        CheckConstraint("quantity > 0 AND quantity <= 50", name="ck_cart_item_qty"),
    )


class Confirmation(Base):
    __tablename__ = "confirmations"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    cart_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("carts.id", ondelete="CASCADE"), nullable=False
    )
    snapshot_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    total_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    requires_high_value_confirm: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (Index("ix_confirmations_user_cart", "user_id", "cart_id"),)


class Order(Base):
    __tablename__ = "orders"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    restaurant_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("restaurants.id", ondelete="RESTRICT"), nullable=False
    )
    confirmation_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("confirmations.id", ondelete="RESTRICT"), unique=True, nullable=False
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default=OrderStatus.PLACED.value, index=True)
    subtotal_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    delivery_fee_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    tax_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    total_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    eta_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    items: Mapped[list[OrderItem]] = relationship(back_populates="order", cascade="all, delete-orphan")


class OrderItem(Base):
    __tablename__ = "order_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    order_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True
    )
    dish_id: Mapped[str] = mapped_column(String(16), nullable=False)
    dish_name: Mapped[str] = mapped_column(String(200), nullable=False)
    unit_price_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    line_total_inr: Mapped[int] = mapped_column(Integer, nullable=False)

    order: Mapped[Order] = relationship(back_populates="items")
