"""Authoritative diet and allergen eligibility rules.

Uses structured dataset fields only — never infers dietary suitability
or allergen absence from free-text descriptions.
"""

from __future__ import annotations

from app.models.entities import DietType, Dish, User


def check_dish_eligibility(dish: Dish, user: User) -> tuple[bool, str | None]:
    diet = (user.diet or DietType.NONVEG.value).lower()
    veg_type = (dish.veg_type or "").lower()

    if diet == DietType.VEG.value:
        if veg_type != "veg":
            return False, f"Diet violation: user is veg, dish is {veg_type}"
    elif diet == DietType.EGGETARIAN.value:
        if veg_type not in ("veg", "egg"):
            return False, f"Diet violation: user is eggetarian, dish is {veg_type}"
    elif diet == DietType.JAIN.value:
        if veg_type != "veg" or not bool(dish.jain_friendly):
            return False, "Diet violation: dish is not structured as veg + jain_friendly"
    elif diet == DietType.NONVEG.value:
        if veg_type not in ("veg", "egg", "nonveg"):
            return False, "Unknown dish veg_type; failing closed"
    else:
        return False, f"Unknown user diet '{diet}'; failing closed"

    user_allergens = {a.strip().lower() for a in (user.allergens or []) if a.strip()}
    dish_allergens = {a.strip().lower() for a in (dish.allergens or []) if a.strip()}
    overlap = sorted(user_allergens & dish_allergens)
    if overlap:
        return False, f"Allergen violation: dish contains {', '.join(overlap)}"

    return True, None
