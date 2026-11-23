from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    app_name: str = "NetPilot AI"
    secret_key: str = "netpilot-development-secret-change-me"
    access_token_expire_minutes: int = 60 * 12
    database_url: str = f"sqlite:///{BASE_DIR / 'netpilot.db'}"

    admin_username: str = "admin"
    admin_password: str = "admin123"

    poll_tick_seconds: int = 10
    max_poll_workers: int = 8

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    model_config = SettingsConfigDict(env_file=BASE_DIR / ".env", extra="ignore")

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
