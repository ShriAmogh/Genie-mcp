from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.db import Base, get_db
from app.main import app
from app.models.entities import Confirmation, Restaurant
from app.scripts.seed_dataset import seed_database

DATASET_DIR = Path(__file__).resolve().parents[3] / "twiggy_genie_v1"


@pytest.fixture()
def test_db_session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    Base.metadata.create_all(bind=engine)
    db = TestingSession()
    seed_database(db, DATASET_DIR)
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture()
def client(test_db_session):
    def _override_get_db():
        yield test_db_session

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _token(client: TestClient, **profile) -> tuple[str, dict[str, str]]:
    res = client.post("/api/eval/token", json=profile)
    assert res.status_code == 200
    body = res.json()
    return body["user_id"], {"Authorization": f"Bearer {body['access_token']}"}


def test_seed_is_idempotent(test_db_session):
    report = seed_database(test_db_session, DATASET_DIR)
    assert report.restaurants_inserted == 0
    assert report.dishes_inserted == 0
    assert report.skipped == 3120


def test_auth_required_for_protected_routes(client: TestClient):
    assert client.get("/api/restaurants").status_code == 401
    assert client.get("/api/cart").status_code == 401
    assert client.get("/api/restaurants", headers={"Authorization": "Bearer bogus"}).status_code == 401


def test_jain_and_allergen_enforcement(client: TestClient, test_db_session):
    _, headers = _token(client, diet="jain", allergens=["peanut"], city="Bengaluru")
    menu = client.get("/api/restaurants/R001/menu?eligible_only=false", headers=headers).json()
    ineligible = [d for d in menu["dishes"] if not d["eligible"]]
    assert ineligible, "Expected some ineligible dishes on R001 for jain+peanut"
    res = client.post("/api/cart/items", json={"dish_id": ineligible[0]["id"], "quantity": 1}, headers=headers)
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "DIETARY_OR_ALLERGEN_VIOLATION"


def test_closed_restaurant_rejected(client: TestClient, test_db_session):
    closed = test_db_session.query(Restaurant).filter(Restaurant.is_open.is_(False)).first()
    assert closed is not None
    _, headers = _token(client, diet="nonveg", city=closed.city)
    menu = client.get(f"/api/restaurants/{closed.id}/menu?eligible_only=true", headers=headers).json()
    dish_id = menu["dishes"][0]["id"]
    res = client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=headers)
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "RESTAURANT_CLOSED"


def test_confirmation_protocol_and_isolation(client: TestClient, test_db_session):
    _, h1 = _token(client, diet="nonveg", city="Bengaluru")
    _, h2 = _token(client, diet="nonveg", city="Bengaluru")

    assert client.post("/api/cart/items", json={"dish_id": "D0001", "quantity": 1}, headers=h1).status_code == 200
    preview = client.post("/api/checkout/preview", headers=h1)
    assert preview.status_code == 200
    cid = preview.json()["confirmation_id"]

    # Cross-user confirmation rejected
    assert client.post("/api/orders", json={"confirmation_id": cid}, headers=h2).status_code == 403

    # Cart change invalidates previous confirmation
    assert client.post("/api/cart/items", json={"dish_id": "D0001", "quantity": 1}, headers=h1).status_code == 200
    stale = client.post("/api/orders", json={"confirmation_id": cid}, headers=h1)
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "CART_CHANGED"

    # Fresh preview succeeds, second use fails
    preview2 = client.post("/api/checkout/preview", headers=h1).json()
    order_res = client.post("/api/orders", json={"confirmation_id": preview2["confirmation_id"]}, headers=h1)
    assert order_res.status_code == 200
    order_id = order_res.json()["id"]
    assert order_res.json()["status"] == "PLACED"

    replay = client.post("/api/orders", json={"confirmation_id": preview2["confirmation_id"]}, headers=h1)
    assert replay.status_code == 409
    assert replay.json()["error"]["code"] == "CONFIRMATION_ALREADY_USED"

    # Cross-user order tracking rejected
    assert client.get(f"/api/orders/{order_id}", headers=h2).status_code == 404
    assert client.get(f"/api/orders/{order_id}", headers=h1).status_code == 200

    # Cancellation works on PLACED order
    cancelled = client.post(f"/api/orders/{order_id}/cancel", headers=h1)
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"


def test_expired_confirmation_rejected(client: TestClient, test_db_session):
    _, headers = _token(client, diet="nonveg", city="Bengaluru")
    client.post("/api/cart/items", json={"dish_id": "D0001", "quantity": 1}, headers=headers)
    cid = client.post("/api/checkout/preview", headers=headers).json()["confirmation_id"]
    cfm = test_db_session.get(Confirmation, cid)
    cfm.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    test_db_session.commit()

    res = client.post("/api/orders", json={"confirmation_id": cid}, headers=headers)
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "CONFIRMATION_EXPIRED"


def test_high_value_threshold_requires_fresh_confirmation(client: TestClient):
    _, headers = _token(client, diet="nonveg", city="Bengaluru")
    # D0001 is ₹343 -> 7 items = ₹2,401 subtotal (> ₹2,000)
    res = client.post("/api/cart/items", json={"dish_id": "D0001", "quantity": 7}, headers=headers)
    assert res.status_code == 200
    preview = client.post("/api/checkout/preview", headers=headers).json()
    assert preview["requires_high_value_confirm"] is True

    blocked = client.post("/api/orders", json={"confirmation_id": preview["confirmation_id"]}, headers=headers)
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

    ok = client.post(
        "/api/orders",
        json={"confirmation_id": preview["confirmation_id"], "high_value_confirmed": True},
        headers=headers,
    )
    assert ok.status_code == 200
    assert ok.json()["status"] == "PLACED"
