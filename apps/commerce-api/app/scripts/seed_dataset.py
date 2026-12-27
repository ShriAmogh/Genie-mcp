"""Validate and idempotently seed the Twiggy Genie dataset (v1).

Preserves restaurant IDs (R001-R120) and dish IDs (D0001-D3000) without
mutating any raw source files. Fails loudly with row IDs on any anomaly.
"""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import Base, SessionLocal, engine
from app.models.entities import Dish, Restaurant

EXPECTED_RESTAURANTS = 120
EXPECTED_DISHES = 3000
VALID_VEG_TYPES = {"veg", "egg", "nonveg"}
HOURS_RE = re.compile(r"^\d{2}:\d{2}-\d{2}:\d{2}$")


@dataclass
class SeedReport:
    restaurants_inserted: int = 0
    restaurants_updated: int = 0
    dishes_inserted: int = 0
    dishes_updated: int = 0
    skipped: int = 0
    invalid: int = 0


def _validate_restaurants(rows: list[dict]) -> None:
    if len(rows) != EXPECTED_RESTAURANTS:
        raise ValueError(f"Expected {EXPECTED_RESTAURANTS} restaurants, got {len(rows)}")
    seen: set[str] = set()
    for row in rows:
        rid = row.get("id")
        if not isinstance(rid, str) or not re.match(r"^R\d{3}$", rid):
            raise ValueError(f"Invalid restaurant id: {rid!r}")
        if rid in seen:
            raise ValueError(f"Duplicate restaurant id: {rid}")
        seen.add(rid)
        for field in ("name", "city", "cuisine", "description", "open_hours"):
            if not isinstance(row.get(field), str) or (field != "description" and not row[field].strip()):
                raise ValueError(f"Restaurant {rid}: invalid {field}={row.get(field)!r}")
        if not HOURS_RE.match(row["open_hours"]):
            raise ValueError(f"Restaurant {rid}: invalid open_hours={row['open_hours']!r}")
        if not isinstance(row.get("is_open"), bool):
            raise ValueError(f"Restaurant {rid}: is_open must be bool")
        if not (-90 <= float(row["lat"]) <= 90 and -180 <= float(row["lng"]) <= 180):
            raise ValueError(f"Restaurant {rid}: invalid coordinates ({row['lat']}, {row['lng']})")
        if not (0 <= float(row["rating"]) <= 5):
            raise ValueError(f"Restaurant {rid}: invalid rating {row['rating']}")
        if row["price_band"] not in (1, 2, 3, 4):
            raise ValueError(f"Restaurant {rid}: invalid price_band {row['price_band']}")


def _validate_dishes(rows: list[dict], restaurant_ids: set[str]) -> None:
    if len(rows) != EXPECTED_DISHES:
        raise ValueError(f"Expected {EXPECTED_DISHES} dishes, got {len(rows)}")
    seen: set[str] = set()
    for row in rows:
        did = row.get("id")
        if not isinstance(did, str) or not re.match(r"^D\d{4}$", did):
            raise ValueError(f"Invalid dish id: {did!r}")
        if did in seen:
            raise ValueError(f"Duplicate dish id: {did}")
        seen.add(did)
        rid = row.get("restaurant_id")
        if rid not in restaurant_ids:
            raise ValueError(f"Dish {did}: unknown restaurant_id {rid!r}")
        if not isinstance(row.get("name"), str) or not row["name"].strip():
            raise ValueError(f"Dish {did}: invalid name")
        if row.get("veg_type") not in VALID_VEG_TYPES:
            raise ValueError(f"Dish {did}: invalid veg_type {row.get('veg_type')!r}")
        if not isinstance(row.get("jain_friendly"), bool):
            raise ValueError(f"Dish {did}: jain_friendly must be bool")
        if not isinstance(row.get("spice_level"), int) or not (0 <= row["spice_level"] <= 5):
            raise ValueError(f"Dish {did}: invalid spice_level {row.get('spice_level')!r}")
        allergens = row.get("allergens")
        if not isinstance(allergens, list) or not all(isinstance(a, str) for a in allergens):
            raise ValueError(f"Dish {did}: allergens must be list[str]")
        if not isinstance(row.get("price"), int) or row["price"] <= 0:
            raise ValueError(f"Dish {did}: invalid price {row.get('price')!r}")
        if not isinstance(row.get("prep_minutes"), int) or row["prep_minutes"] <= 0:
            raise ValueError(f"Dish {did}: invalid prep_minutes {row.get('prep_minutes')!r}")
        if not (0 <= float(row["rating"]) <= 5):
            raise ValueError(f"Dish {did}: invalid rating {row['rating']}")


def load_and_validate(dataset_dir: Path) -> tuple[list[dict], list[dict]]:
    restaurants = json.loads((dataset_dir / "restaurants.json").read_text(encoding="utf-8"))
    dishes = json.loads((dataset_dir / "dishes.json").read_text(encoding="utf-8"))
    _validate_restaurants(restaurants)
    _validate_dishes(dishes, {r["id"] for r in restaurants})
    return restaurants, dishes


def seed_database(db: Session, dataset_dir: Path) -> SeedReport:
    restaurants, dishes = load_and_validate(dataset_dir)
    report = SeedReport()

    existing_restaurants = {r.id: r for r in db.execute(select(Restaurant)).scalars().all()}
    new_restaurants: list[Restaurant] = []
    for row in restaurants:
        existing = existing_restaurants.get(row["id"])
        if existing is None:
            new_restaurants.append(Restaurant(**row))
            report.restaurants_inserted += 1
        else:
            changed = False
            for k, v in row.items():
                if getattr(existing, k) != v:
                    setattr(existing, k, v)
                    changed = True
            if changed:
                report.restaurants_updated += 1
            else:
                report.skipped += 1
    if new_restaurants:
        db.add_all(new_restaurants)

    db.flush()

    existing_dishes = {d.id: d for d in db.execute(select(Dish)).scalars().all()}
    new_dishes: list[Dish] = []
    for row in dishes:
        existing = existing_dishes.get(row["id"])
        normalized = {**row, "allergens": sorted({a.strip().lower() for a in row["allergens"] if a.strip()})}
        if existing is None:
            new_dishes.append(Dish(**normalized))
            report.dishes_inserted += 1
        else:
            changed = False
            for k, v in normalized.items():
                if getattr(existing, k) != v:
                    setattr(existing, k, v)
                    changed = True
            if changed:
                report.dishes_updated += 1
            else:
                report.skipped += 1
    if new_dishes:
        db.add_all(new_dishes)

    db.commit()
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate and seed Twiggy Genie dataset.")
    parser.add_argument("--dataset-dir", type=Path, default=settings.dataset_dir)
    args = parser.parse_args()

    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        report = seed_database(db, args.dataset_dir)
    print(
        f"Seed complete: restaurants(+{report.restaurants_inserted}/~{report.restaurants_updated}), "
        f"dishes(+{report.dishes_inserted}/~{report.dishes_updated}), "
        f"unchanged={report.skipped}, invalid={report.invalid}"
    )


if __name__ == "__main__":
    main()
