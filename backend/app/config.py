from pathlib import Path

from dotenv import load_dotenv
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = BACKEND_DIR.parent
ENV_FILE = BACKEND_DIR / ".env"
FALLBACK_ENV_FILE = ROOT_DIR / ".env"

if ENV_FILE.exists():
    load_dotenv(ENV_FILE, override=True)
elif FALLBACK_ENV_FILE.exists():
    load_dotenv(FALLBACK_ENV_FILE, override=True)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE if ENV_FILE.exists() else FALLBACK_ENV_FILE),
        extra="ignore",
    )

    ark_api_key: str = Field(default="", alias="ARK_API_KEY")
    ark_base_url: str = Field(default="https://ark.cn-beijing.volces.com/api/v3", alias="ARK_BASE_URL")

    tos_access_key: str = Field(default="", alias="TOS_ACCESS_KEY")
    tos_secret_key: str = Field(default="", alias="TOS_SECRET_KEY")
    tos_endpoint: str = Field(default="tos-cn-beijing.volces.com", alias="TOS_ENDPOINT")
    tos_region: str = Field(default="cn-beijing", alias="TOS_REGION")
    tos_bucket: str = Field(default="", alias="TOS_BUCKET")

    backend_host: str = Field(default="127.0.0.1", alias="BACKEND_HOST")
    backend_port: int = Field(default=8123, alias="BACKEND_PORT")
    frontend_origin: str = Field(default="*", alias="FRONTEND_ORIGIN")
    admin_token: str = Field(default="", alias="ADMIN_TOKEN")
    site_url: str = Field(default="http://127.0.0.1:5622", alias="SITE_URL")

    price_seedance_20_cents: int = Field(default=500, alias="PRICE_SEEDANCE_20_CENTS")
    price_seedance_20_fast_cents: int = Field(default=300, alias="PRICE_SEEDANCE_20_FAST_CENTS")
    price_seedance_15_pro_cents: int = Field(default=400, alias="PRICE_SEEDANCE_15_PRO_CENTS")
    price_default_cents: int = Field(default=500, alias="PRICE_DEFAULT_CENTS")
    points_per_cny: int = Field(default=100, alias="POINTS_PER_CNY")

    alipay_gateway: str = Field(default="https://openapi.alipay.com/gateway.do", alias="ALIPAY_GATEWAY")
    alipay_app_id: str = Field(default="", alias="ALIPAY_APP_ID")
    alipay_app_private_key: str = Field(default="", alias="ALIPAY_APP_PRIVATE_KEY")
    alipay_public_key: str = Field(default="", alias="ALIPAY_PUBLIC_KEY")
    alipay_notify_path: str = Field(default="/api/payments/alipay/notify", alias="ALIPAY_NOTIFY_PATH")
    alipay_return_path: str = Field(default="/api/payments/alipay/return", alias="ALIPAY_RETURN_PATH")

    smtp_host: str = Field(default="", alias="SMTP_HOST")
    smtp_port: int = Field(default=465, alias="SMTP_PORT")
    smtp_user: str = Field(default="", alias="SMTP_USER")
    smtp_password: str = Field(default="", alias="SMTP_PASSWORD")
    smtp_from_email: str = Field(default="", alias="SMTP_FROM_EMAIL")
    smtp_from_name: str = Field(default="Seedance Studio", alias="SMTP_FROM_NAME")
    smtp_use_ssl: bool = Field(default=True, alias="SMTP_USE_SSL")
    smtp_use_tls: bool = Field(default=False, alias="SMTP_USE_TLS")
    email_code_expire_seconds: int = Field(default=300, alias="EMAIL_CODE_EXPIRE_SECONDS")
    email_code_resend_seconds: int = Field(default=60, alias="EMAIL_CODE_RESEND_SECONDS")
    auth_rate_limit_window_seconds: int = Field(default=600, alias="AUTH_RATE_LIMIT_WINDOW_SECONDS")
    auth_rate_limit_block_seconds: int = Field(default=900, alias="AUTH_RATE_LIMIT_BLOCK_SECONDS")
    auth_rate_limit_ip_attempts: int = Field(default=20, alias="AUTH_RATE_LIMIT_IP_ATTEMPTS")
    auth_rate_limit_identity_attempts: int = Field(default=8, alias="AUTH_RATE_LIMIT_IDENTITY_ATTEMPTS")
    register_rate_limit_ip_attempts: int = Field(default=6, alias="REGISTER_RATE_LIMIT_IP_ATTEMPTS")
    email_send_rate_limit_ip_attempts: int = Field(default=6, alias="EMAIL_SEND_RATE_LIMIT_IP_ATTEMPTS")
    email_send_rate_limit_identity_attempts: int = Field(default=3, alias="EMAIL_SEND_RATE_LIMIT_IDENTITY_ATTEMPTS")

    storage_dir: Path = BACKEND_DIR / "storage"
    uploads_dir: Path = BACKEND_DIR / "storage" / "uploads"
    outputs_dir: Path = Field(default=BACKEND_DIR / "storage" / "outputs", alias="OUTPUTS_DIR")
    db_path: Path = BACKEND_DIR / "storage" / "tasks.json"
    clients_db_path: Path = BACKEND_DIR / "storage" / "clients.json"
    ledger_db_path: Path = BACKEND_DIR / "storage" / "ledger.json"
    orders_db_path: Path = BACKEND_DIR / "storage" / "orders.json"
    api_keys_db_path: Path = BACKEND_DIR / "storage" / "api_keys.json"


settings = Settings()
settings.uploads_dir.mkdir(parents=True, exist_ok=True)
settings.outputs_dir.mkdir(parents=True, exist_ok=True)
settings.storage_dir.mkdir(parents=True, exist_ok=True)
