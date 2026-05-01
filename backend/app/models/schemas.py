from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


StatusType = Literal["queued", "running", "succeeded", "failed", "expired", "cancelled"]
OwnerType = Literal["local", "client"]
LedgerKind = Literal["topup", "task_charge", "refund", "adjustment"]
OrderStatus = Literal["pending", "paid", "closed", "failed"]
EmailCodePurpose = Literal["login", "register"]
UploadPurpose = Literal["first_frame", "last_frame", "reference_image", "reference_video", "reference_audio"]


class TaskRecord(BaseModel):
    task_id: str
    ark_task_id: str | None = None
    model: str
    owner_type: OwnerType = "local"
    client_id: str | None = None
    charge_cents: int = 0
    charge_points: int = 0
    billing_status: str = "not_applicable"
    billed_at: float | None = None
    status: str = "queued"
    ark_status: str | None = None
    prompt: str
    created_at: float
    updated_at: float
    video_url: str | None = None
    last_frame_url: str | None = None
    local_video_url: str | None = None
    local_last_frame_url: str | None = None
    output_file: str | None = None
    last_frame_file: str | None = None
    error: dict[str, Any] | None = None
    logs: list[str] = Field(default_factory=list)
    request_payload: dict[str, Any] = Field(default_factory=dict)
    result_payload: dict[str, Any] | None = None
    deleted: bool = False


class TaskListResponse(BaseModel):
    items: list[TaskRecord]
    total: int


class StartResponse(BaseModel):
    ok: bool = True
    task_id: str


class ActionResponse(BaseModel):
    ok: bool = True
    message: str
    cooldown_seconds: int | None = None


class ClientAccount(BaseModel):
    client_id: str
    name: str
    email: str = ""
    api_key: str
    enabled: bool = True
    balance_cents: int = 0
    balance_points: int = 0
    note: str = ""
    password_salt: str = ""
    password_hash: str = ""
    auth_token: str | None = None
    auth_token_created_at: float | None = None
    created_at: float
    updated_at: float


class LedgerEntry(BaseModel):
    ledger_id: str
    client_id: str
    task_id: str | None = None
    kind: LedgerKind
    amount_cents: int
    balance_after_cents: int
    amount_points: int = 0
    balance_after_points: int = 0
    description: str = ""
    created_at: float


class CreateClientRequest(BaseModel):
    name: str
    initial_balance_cents: int = 0
    note: str = ""


class TopUpRequest(BaseModel):
    amount_cents: int
    note: str = ""


class UpdateClientRequest(BaseModel):
    name: str | None = None
    note: str | None = None
    enabled: bool | None = None


class ClientPublicView(BaseModel):
    client_id: str
    name: str
    email: str = ""
    enabled: bool
    balance_cents: int
    balance_points: int = 0
    note: str = ""
    created_at: float
    updated_at: float


class ClientWithKeyResponse(BaseModel):
    ok: bool = True
    client: ClientPublicView
    api_key: str


class ClientListResponse(BaseModel):
    items: list[ClientPublicView]
    total: int


class LedgerListResponse(BaseModel):
    items: list[LedgerEntry]
    total: int


class ClientTaskView(BaseModel):
    task_id: str
    model: str
    status: str
    prompt: str
    created_at: float
    updated_at: float
    video_url: str | None = None
    last_frame_url: str | None = None
    local_video_url: str | None = None
    local_last_frame_url: str | None = None
    error: dict[str, Any] | None = None
    logs: list[str] = Field(default_factory=list)
    charge_cents: int = 0
    charge_points: int = 0
    billing_status: str = "not_applicable"


class ClientTaskListResponse(BaseModel):
    items: list[ClientTaskView]
    total: int


class ResellerStartResponse(BaseModel):
    ok: bool = True
    task_id: str
    charge_cents: int
    balance_cents: int


class PortalRegisterRequest(BaseModel):
    name: str
    email: str
    code: str
    password: str


class PortalLoginRequest(BaseModel):
    account: str
    password: str


class PortalAuthResponse(BaseModel):
    ok: bool = True
    token: str
    client: ClientPublicView


class SendEmailCodeRequest(BaseModel):
    email: str
    purpose: EmailCodePurpose = "login"


class PortalUploadTicketRequest(BaseModel):
    filename: str
    purpose: UploadPurpose


class PortalUploadTicketResponse(BaseModel):
    ok: bool = True
    upload_url: str
    file_url: str
    object_key: str
    expires_in: int = 1800


class PortalCodeLoginRequest(BaseModel):
    email: str
    code: str


class PortalCodeRegisterRequest(BaseModel):
    name: str
    email: str
    code: str
    password: str


class PortalStartResponse(BaseModel):
    ok: bool = True
    task_id: str
    charge_points: int
    balance_points: int


class PaymentOrderRecord(BaseModel):
    order_id: str
    client_id: str
    amount_yuan: int
    points: int
    subject: str
    status: OrderStatus = "pending"
    provider: str = "alipay"
    out_trade_no: str
    payment_url: str | None = None
    paid_at: float | None = None
    created_at: float
    updated_at: float
    raw_notify: dict[str, Any] | None = None


class PaymentOrderPublic(BaseModel):
    order_id: str
    amount_yuan: int
    points: int
    subject: str
    status: OrderStatus
    provider: str
    payment_url: str | None = None
    paid_at: float | None = None
    created_at: float
    updated_at: float


class PaymentOrderListResponse(BaseModel):
    items: list[PaymentOrderPublic]
    total: int


class CreateRechargeOrderRequest(BaseModel):
    amount_yuan: int


class RechargeOrderResponse(BaseModel):
    ok: bool = True
    order: PaymentOrderPublic
    payment_url: str | None = None


class WalletSummaryResponse(BaseModel):
    client: ClientPublicView
    points_per_cny: int
    presets: list[int]
    recent_orders: list[PaymentOrderPublic] = Field(default_factory=list)


class ManagedApiKeyRecord(BaseModel):
    key_id: str
    client_id: str
    name: str
    api_key: str
    enabled: bool = True
    created_at: float
    updated_at: float
    last_used_at: float | None = None


class ManagedApiKeyPublic(BaseModel):
    key_id: str
    name: str
    api_key_preview: str
    api_key: str | None = None
    enabled: bool
    created_at: float
    updated_at: float
    last_used_at: float | None = None


class ApiKeyListResponse(BaseModel):
    items: list[ManagedApiKeyPublic]
    total: int


class CreateManagedApiKeyRequest(BaseModel):
    name: str


class CreateManagedApiKeyResponse(BaseModel):
    ok: bool = True
    item: ManagedApiKeyPublic


class UpdateManagedApiKeyRequest(BaseModel):
    name: str
