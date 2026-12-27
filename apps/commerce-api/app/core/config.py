from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_dataset_dir() -> Path:
    parents = Path(__file__).resolve().parents
    if len(parents) > 4:
        return parents[4] / "twiggy_genie_v1"
    return Path("/data/twiggy_genie_v1")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./twiggy_genie.db"
    dataset_dir: Path = _default_dataset_dir()
    confirmation_ttl_seconds: int = 300
    high_value_threshold_inr: int = 2000
    delivery_fee_inr: int = 40
    tax_rate: float = 0.05
    avg_speed_kmph: float = 24.0


settings = Settings()
