"""Deterministic ETA estimation model: prep_minutes + travel time.

Uses Haversine distance from restaurant coordinates to user coordinates,
with a documented city-centre fallback when user coordinates are absent.
Does not claim live traffic precision.
"""

from __future__ import annotations

import math

from app.core.config import settings

CITY_CENTRES: dict[str, tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "mumbai": (19.0760, 72.8777),
    "delhi": (28.6139, 77.2090),
    "hyderabad": (17.3850, 78.4867),
    "chennai": (13.0827, 80.2707),
    "pune": (18.5204, 73.8567),
}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def estimate_eta_minutes(
    *,
    prep_minutes: int,
    rest_lat: float,
    rest_lng: float,
    city: str,
    user_lat: float | None = None,
    user_lng: float | None = None,
) -> int:
    if user_lat is not None and user_lng is not None:
        dest_lat, dest_lng = user_lat, user_lng
    else:
        dest_lat, dest_lng = CITY_CENTRES.get(city.strip().lower(), CITY_CENTRES["bengaluru"])

    distance_km = haversine_km(rest_lat, rest_lng, dest_lat, dest_lng)
    travel_minutes = max(5, round((distance_km / max(settings.avg_speed_kmph, 1.0)) * 60))
    return prep_minutes + travel_minutes
