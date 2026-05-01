from __future__ import annotations

import json
import uuid

from fastapi import APIRouter, Body, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import HTMLResponse, PlainTextResponse, RedirectResponse

from app.config import settings
from app.models.schemas import (
    ActionResponse,
    ApiKeyListResponse,
    ClientListResponse,
    ClientPublicView,
    ClientTaskListResponse,
    ClientTaskView,
    ClientWithKeyResponse,
    CreateManagedApiKeyRequest,
    CreateManagedApiKeyResponse,
    CreateClientRequest,
    CreateRechargeOrderRequest,
    LedgerListResponse,
    PaymentOrderListResponse,
    PortalUploadTicketRequest,
    PortalUploadTicketResponse,
    PortalCodeLoginRequest,
    PortalCodeRegisterRequest,
    PortalAuthResponse,
    PortalLoginRequest,
    PortalRegisterRequest,
    PortalStartResponse,
    RechargeOrderResponse,
    ResellerStartResponse,
    SendEmailCodeRequest,
    StartResponse,
    TopUpRequest,
    UpdateClientRequest,
    UpdateManagedApiKeyRequest,
    WalletSummaryResponse,
)
from app.services.alipay_service import alipay_service
from app.services.api_key_service import api_key_service
from app.services.ark_service import ark_service
from app.services.email_code_service import email_code_service
from app.services.generation_service import generation_service
from app.services.order_service import order_service
from app.services.request_guard_service import request_guard_service
from app.services.reseller_service import reseller_service
from app.services.store import store
from app.services.tos_service import tos_service

router = APIRouter(prefix="/api")


def _extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    prefix = "bearer "
    if authorization.lower().startswith(prefix):
        return authorization[len(prefix):].strip()
    return authorization.strip()


def _require_admin(authorization: str | None, x_admin_token: str | None):
    if not settings.admin_token:
        raise HTTPException(status_code=500, detail="ADMIN_TOKEN 未配置")
    token = x_admin_token or _extract_bearer_token(authorization)
    if token != settings.admin_token:
        raise HTTPException(status_code=401, detail="管理员鉴权失败")


def _require_client(authorization: str | None, x_api_key: str | None):
    token = x_api_key or _extract_bearer_token(authorization)
    api_key_item = api_key_service.authenticate(token or "")
    client = None
    if api_key_item:
        client = reseller_service.get_client(api_key_item.client_id)
        if not client or not client.enabled:
            client = None
    if not client:
        client = reseller_service.authenticate(token or "")
    if not client:
        raise HTTPException(status_code=401, detail="API Key 无效或客户已禁用")
    return client


def _require_portal_user(authorization: str | None):
    token = _extract_bearer_token(authorization)
    client = reseller_service.authenticate_portal_token(token or "")
    if not client:
        raise HTTPException(status_code=401, detail="登录状态已失效，请重新登录")
    return client


def _client_ip(request: Request) -> str:
    forwarded_for = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    real_ip = (request.headers.get("x-real-ip") or "").strip()
    return forwarded_for or real_ip or (request.client.host if request.client else "unknown")


def _enforce_guard(
    *,
    scope: str,
    identity: str,
    limit: int,
    message: str,
    window_seconds: int | None = None,
    block_seconds: int | None = None,
):
    try:
        request_guard_service.enforce(
            scope=scope,
            identity=identity,
            limit=limit,
            window_seconds=window_seconds or settings.auth_rate_limit_window_seconds,
            block_seconds=block_seconds or settings.auth_rate_limit_block_seconds,
            message=message,
        )
    except ValueError as e:
        raise HTTPException(status_code=429, detail=str(e))


def _build_client_task_view(task) -> ClientTaskView:
    return ClientTaskView(
        task_id=task.task_id,
        model=task.model,
        status=task.status,
        prompt=task.prompt,
        created_at=task.created_at,
        updated_at=task.updated_at,
        video_url=task.video_url,
        last_frame_url=task.last_frame_url,
        local_video_url=task.local_video_url,
        local_last_frame_url=task.local_last_frame_url,
        error=task.error,
        logs=task.logs,
        charge_cents=task.charge_cents,
        charge_points=task.charge_points,
        billing_status=task.billing_status,
    )


def _task_public_content(task) -> dict:
    content: dict[str, str] = {}
    if task.local_video_url:
        content["video_url"] = f"{settings.site_url.rstrip('/')}{task.local_video_url}"
    elif task.video_url:
        content["video_url"] = task.video_url
    if task.local_last_frame_url:
        content["last_frame_url"] = f"{settings.site_url.rstrip('/')}{task.local_last_frame_url}"
    elif task.last_frame_url:
        content["last_frame_url"] = task.last_frame_url
    return content


def _compatible_task_payload(task) -> dict:
    payload = {
        "id": task.task_id,
        "model": task.model,
        "status": task.status,
        "content": _task_public_content(task),
    }
    if task.error:
        payload["error"] = task.error
    return payload


@router.post("/start", response_model=StartResponse)
async def start_generation(
    model: str = Form(...),
    prompt: str = Form(""),
    ratio: str = Form("adaptive"),
    duration: int = Form(5),
    resolution: str = Form("720p"),
    seed: int = Form(-1),
    generate_audio: bool = Form(True),
    watermark: bool = Form(False),
    camera_fixed: bool = Form(False),
    return_last_frame: bool = Form(True),
    service_tier: str = Form(""),
    execution_expires_after: int = Form(172800),
    callback_url: str | None = Form(None),
    safety_identifier: str | None = Form(None),
    audio_as_base64: bool = Form(False),
    poll_interval: int = Form(5),
    first_frame: UploadFile | None = File(None),
    last_frame: UploadFile | None = File(None),
    reference_images: list[UploadFile] = File(default=[]),
    reference_videos: list[UploadFile] = File(default=[]),
    reference_audios: list[UploadFile] = File(default=[]),
):
    try:
        task_id = generation_service.start_task(
            model=model,
            prompt=prompt,
            first_frame=first_frame,
            last_frame=last_frame,
            reference_images=reference_images,
            reference_videos=reference_videos,
            reference_audios=reference_audios,
            ratio=ratio,
            duration=duration,
            resolution=resolution,
            seed=seed,
            generate_audio=generate_audio,
            watermark=watermark,
            camera_fixed=camera_fixed,
            return_last_frame=return_last_frame,
            service_tier=service_tier,
            execution_expires_after=execution_expires_after,
            callback_url=callback_url,
            safety_identifier=safety_identifier,
            audio_as_base64=audio_as_base64,
            poll_interval=poll_interval,
        )
        return StartResponse(task_id=task_id)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/task/{task_id}")
def get_task(task_id: str):
    task = store.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    return task.model_dump()


@router.get("/tasks")
def list_local_tasks():
    items = [item.model_dump() for item in store.list() if not item.deleted]
    return {"items": items, "total": len(items)}


@router.get("/remote-tasks")
def list_remote_tasks(page_num: int = 1, page_size: int = 20, status: str | None = None, model: str | None = None, service_tier: str | None = None):
    try:
        return ark_service.list_tasks(page_num=page_num, page_size=page_size, status=status, model=model, service_tier=service_tier)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/task/{task_id}", response_model=ActionResponse)
def delete_or_cancel_task(task_id: str):
    task = store.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    if not task.ark_task_id:
        raise HTTPException(status_code=400, detail="Ark 任务尚未创建")
    try:
        ark_service.delete_task(task.ark_task_id)
        store.append_log(task_id, "已调用远端 DELETE 接口")
        refreshed = None
        try:
            refreshed = ark_service.get_task(task.ark_task_id)
        except Exception:
            refreshed = None
        if refreshed:
            store.update(task_id, status=refreshed.get("status", task.status), result_payload=refreshed)
            return ActionResponse(message=f"远端操作完成，当前状态：{refreshed.get('status', 'unknown')}")
        store.update(task_id, deleted=True)
        return ActionResponse(message="远端任务记录已删除")
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/reseller/admin/clients", response_model=ClientWithKeyResponse)
def create_reseller_client(
    payload: CreateClientRequest,
    authorization: str | None = Header(default=None),
    x_admin_token: str | None = Header(default=None),
):
    _require_admin(authorization, x_admin_token)
    try:
        client, api_key = reseller_service.create_client(
            name=payload.name,
            initial_balance_cents=payload.initial_balance_cents,
            note=payload.note,
        )
        return ClientWithKeyResponse(client=client, api_key=api_key)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/reseller/admin/clients", response_model=ClientListResponse)
def list_reseller_clients(
    portal_only: bool = False,
    authorization: str | None = Header(default=None),
    x_admin_token: str | None = Header(default=None),
):
    _require_admin(authorization, x_admin_token)
    items = reseller_service.list_clients(portal_only=portal_only)
    return ClientListResponse(items=items, total=len(items))


@router.post("/reseller/admin/clients/{client_id}/topup", response_model=ClientPublicView)
def top_up_reseller_client(
    client_id: str,
    payload: TopUpRequest,
    authorization: str | None = Header(default=None),
    x_admin_token: str | None = Header(default=None),
):
    _require_admin(authorization, x_admin_token)
    try:
        return reseller_service.top_up(client_id, payload.amount_cents, payload.note)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.patch("/reseller/admin/clients/{client_id}", response_model=ClientPublicView)
def update_reseller_client(
    client_id: str,
    payload: UpdateClientRequest,
    authorization: str | None = Header(default=None),
    x_admin_token: str | None = Header(default=None),
):
    _require_admin(authorization, x_admin_token)
    try:
        return reseller_service.update_client(
            client_id=client_id,
            name=payload.name,
            note=payload.note,
            enabled=payload.enabled,
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/reseller/admin/clients/{client_id}/regenerate-key", response_model=ClientWithKeyResponse)
def regenerate_reseller_client_key(
    client_id: str,
    authorization: str | None = Header(default=None),
    x_admin_token: str | None = Header(default=None),
):
    _require_admin(authorization, x_admin_token)
    try:
        client, api_key = reseller_service.regenerate_api_key(client_id)
        return ClientWithKeyResponse(client=client, api_key=api_key)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/reseller/admin/ledger", response_model=LedgerListResponse)
def list_reseller_ledger(
    client_id: str | None = None,
    portal_only: bool = False,
    authorization: str | None = Header(default=None),
    x_admin_token: str | None = Header(default=None),
):
    _require_admin(authorization, x_admin_token)
    items = reseller_service.list_ledger(client_id=client_id, portal_only=portal_only)
    return LedgerListResponse(items=items, total=len(items))


@router.get("/reseller/admin/verify", response_model=ActionResponse)
def verify_reseller_admin(
    authorization: str | None = Header(default=None),
    x_admin_token: str | None = Header(default=None),
):
    _require_admin(authorization, x_admin_token)
    return ActionResponse(message="管理员鉴权成功")


@router.get("/reseller/v1/me", response_model=ClientPublicView)
def reseller_me(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
):
    client = _require_client(authorization, x_api_key)
    public = reseller_service.get_client_public(client.client_id)
    if not public:
        raise HTTPException(status_code=404, detail="客户不存在")
    return public


@router.post("/reseller/v1/start", response_model=ResellerStartResponse)
async def reseller_start_generation(
    model: str = Form(...),
    prompt: str = Form(""),
    ratio: str = Form("adaptive"),
    duration: int = Form(5),
    resolution: str = Form("720p"),
    seed: int = Form(-1),
    generate_audio: bool = Form(True),
    watermark: bool = Form(False),
    camera_fixed: bool = Form(False),
    return_last_frame: bool = Form(True),
    service_tier: str = Form(""),
    execution_expires_after: int = Form(172800),
    callback_url: str | None = Form(None),
    safety_identifier: str | None = Form(None),
    audio_as_base64: bool = Form(False),
    poll_interval: int = Form(5),
    first_frame: UploadFile | None = File(None),
    last_frame: UploadFile | None = File(None),
    reference_images: list[UploadFile] = File(default=[]),
    reference_videos: list[UploadFile] = File(default=[]),
    reference_audios: list[UploadFile] = File(default=[]),
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
):
    client = _require_client(authorization, x_api_key)
    charge_cents = reseller_service.price_for_model(model)
    task_id = uuid.uuid4().hex

    try:
        client_snapshot = reseller_service.ensure_balance(client.client_id, charge_cents)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    try:
        task_id = generation_service.start_task(
            model=model,
            prompt=prompt,
            first_frame=first_frame,
            last_frame=last_frame,
            reference_images=reference_images,
            reference_videos=reference_videos,
            reference_audios=reference_audios,
            ratio=ratio,
            duration=duration,
            resolution=resolution,
            seed=seed,
            generate_audio=generate_audio,
            watermark=watermark,
            camera_fixed=camera_fixed,
            return_last_frame=return_last_frame,
            service_tier=service_tier,
            execution_expires_after=execution_expires_after,
            callback_url=callback_url,
            safety_identifier=safety_identifier,
            audio_as_base64=audio_as_base64,
            poll_interval=poll_interval,
            owner_type="client",
            client_id=client.client_id,
            charge_cents=charge_cents,
            task_id_override=task_id,
        )
        return ResellerStartResponse(
            task_id=task_id,
            charge_cents=charge_cents,
            balance_cents=client_snapshot.balance_cents,
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/reseller/v1/tasks", response_model=ClientTaskListResponse)
def reseller_list_tasks(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
):
    client = _require_client(authorization, x_api_key)
    items = [
        _build_client_task_view(task)
        for task in store.list()
        if task.owner_type == "client" and task.client_id == client.client_id and not task.deleted
    ]
    return ClientTaskListResponse(items=items, total=len(items))


@router.get("/reseller/v1/tasks/{task_id}", response_model=ClientTaskView)
def reseller_get_task(
    task_id: str,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
):
    client = _require_client(authorization, x_api_key)
    task = store.get(task_id)
    if not task or task.owner_type != "client" or task.client_id != client.client_id:
        raise HTTPException(status_code=404, detail="任务不存在")
    return _build_client_task_view(task)


@router.post("/portal/register", response_model=PortalAuthResponse)
def portal_register(payload: PortalRegisterRequest, request: Request):
    username = payload.name.strip().lower()
    email = payload.email.strip().lower()
    _enforce_guard(
        scope="portal_register_ip",
        identity=_client_ip(request),
        limit=settings.register_rate_limit_ip_attempts,
        message="注册请求过于频繁。",
    )
    _enforce_guard(
        scope="portal_register_email",
        identity=email,
        limit=settings.auth_rate_limit_identity_attempts,
        message="该邮箱注册尝试过于频繁。",
    )
    _enforce_guard(
        scope="portal_register_name",
        identity=username,
        limit=settings.auth_rate_limit_identity_attempts,
        message="该用户名注册尝试过于频繁。",
    )
    _enforce_guard(
        scope="portal_register_code_email",
        identity=email,
        limit=settings.auth_rate_limit_identity_attempts,
        message="该邮箱验证码校验过于频繁。",
    )
    try:
        email_code_service.verify_code(payload.email, payload.code, "register")
        client, token = reseller_service.register_portal_user(payload.name, payload.email, payload.password)
        request_guard_service.reset(scope="portal_register_code_email", identity=email)
        return PortalAuthResponse(token=token, client=client)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/portal/email-code/send", response_model=ActionResponse)
def portal_send_email_code(payload: SendEmailCodeRequest, request: Request):
    email = payload.email.strip().lower()
    _enforce_guard(
        scope="portal_email_send_ip",
        identity=_client_ip(request),
        limit=settings.email_send_rate_limit_ip_attempts,
        message="验证码发送过于频繁。",
    )
    _enforce_guard(
        scope=f"portal_email_send_{payload.purpose}",
        identity=email,
        limit=settings.email_send_rate_limit_identity_attempts,
        message="该邮箱验证码发送过于频繁。",
    )
    try:
        if payload.purpose == "register":
            if reseller_service.get_portal_user_by_email(email):
                raise ValueError("该邮箱已注册，请直接登录。")
        else:
            if not reseller_service.get_portal_user_by_email(email):
                raise ValueError("账号不存在，请先注册。")
        email_code_service.send_code(email, payload.purpose)
        return ActionResponse(
            message="验证码已提交发送，请检查邮箱。",
            cooldown_seconds=settings.email_code_resend_seconds,
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/portal/uploads/sign", response_model=PortalUploadTicketResponse)
def portal_sign_upload(
    payload: PortalUploadTicketRequest,
    authorization: str | None = Header(default=None),
):
    _require_portal_user(authorization)
    purpose_prefix = {
        "first_frame": "seedance-input/portal/first-frame",
        "last_frame": "seedance-input/portal/last-frame",
        "reference_image": "seedance-input/portal/reference-image",
        "reference_video": "seedance-input/portal/reference-video",
        "reference_audio": "seedance-input/portal/reference-audio",
    }
    if not payload.filename.strip():
        raise HTTPException(status_code=400, detail="文件名不能为空")
    try:
        ticket = tos_service.create_browser_upload_ticket(
            payload.filename,
            prefix=purpose_prefix[payload.purpose],
        )
        return PortalUploadTicketResponse(**ticket)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/portal/code-login", response_model=PortalAuthResponse)
def portal_code_login(payload: PortalCodeLoginRequest, request: Request):
    email = payload.email.strip().lower()
    _enforce_guard(
        scope="portal_code_login_ip",
        identity=_client_ip(request),
        limit=settings.auth_rate_limit_ip_attempts,
        message="登录验证码校验过于频繁。",
    )
    _enforce_guard(
        scope="portal_code_login_email",
        identity=email,
        limit=settings.auth_rate_limit_identity_attempts,
        message="该邮箱验证码校验过于频繁。",
    )
    try:
        email_code_service.verify_code(payload.email, payload.code, "login")
        client, token = reseller_service.login_portal_user_with_code(payload.email)
        request_guard_service.reset(scope="portal_code_login_email", identity=email)
        return PortalAuthResponse(token=token, client=client)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/portal/code-register", response_model=PortalAuthResponse)
def portal_code_register(payload: PortalCodeRegisterRequest, request: Request):
    email = payload.email.strip().lower()
    _enforce_guard(
        scope="portal_code_register_ip",
        identity=_client_ip(request),
        limit=settings.auth_rate_limit_ip_attempts,
        message="注册验证码校验过于频繁。",
    )
    _enforce_guard(
        scope="portal_code_register_email",
        identity=email,
        limit=settings.auth_rate_limit_identity_attempts,
        message="该邮箱验证码校验过于频繁。",
    )
    try:
        email_code_service.verify_code(payload.email, payload.code, "register")
        client, token = reseller_service.register_portal_user(payload.name, payload.email, payload.password)
        request_guard_service.reset(scope="portal_code_register_email", identity=email)
        return PortalAuthResponse(token=token, client=client)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/portal/login", response_model=PortalAuthResponse)
def portal_login(payload: PortalLoginRequest, request: Request):
    account = payload.account.strip().lower()
    _enforce_guard(
        scope="portal_login_ip",
        identity=_client_ip(request),
        limit=settings.auth_rate_limit_ip_attempts,
        message="登录请求过于频繁。",
    )
    _enforce_guard(
        scope="portal_login_account",
        identity=account,
        limit=settings.auth_rate_limit_identity_attempts,
        message="该账号登录尝试过于频繁。",
    )
    try:
        client, token = reseller_service.login_portal_user(payload.account, payload.password)
        request_guard_service.reset(scope="portal_login_account", identity=account)
        return PortalAuthResponse(token=token, client=client)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/portal/me", response_model=ClientPublicView)
def portal_me(authorization: str | None = Header(default=None)):
    client = _require_portal_user(authorization)
    public = reseller_service.get_client_public(client.client_id)
    if not public:
        raise HTTPException(status_code=404, detail="用户不存在")
    return public


@router.post("/portal/start", response_model=PortalStartResponse)
async def portal_start_generation(
    model: str = Form(...),
    prompt: str = Form(""),
    ratio: str = Form("adaptive"),
    duration: int = Form(5),
    resolution: str = Form("720p"),
    seed: int = Form(-1),
    generate_audio: bool = Form(True),
    watermark: bool = Form(False),
    camera_fixed: bool = Form(False),
    return_last_frame: bool = Form(True),
    service_tier: str = Form(""),
    execution_expires_after: int = Form(172800),
    callback_url: str | None = Form(None),
    safety_identifier: str | None = Form(None),
    audio_as_base64: bool = Form(False),
    poll_interval: int = Form(5),
    first_frame: UploadFile | None = File(None),
    last_frame: UploadFile | None = File(None),
    first_frame_url: str | None = Form(None),
    last_frame_url: str | None = Form(None),
    reference_images: list[UploadFile] = File(default=[]),
    reference_videos: list[UploadFile] = File(default=[]),
    reference_audios: list[UploadFile] = File(default=[]),
    reference_image_urls: list[str] = Form(default=[]),
    reference_video_urls: list[str] = Form(default=[]),
    reference_audio_urls: list[str] = Form(default=[]),
    authorization: str | None = Header(default=None),
):
    client = _require_portal_user(authorization)
    task_id = uuid.uuid4().hex

    try:
        charge_points = reseller_service.points_for_duration(duration)
        client_snapshot = reseller_service.ensure_balance(client.client_id, charge_points)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    try:
        task_id = generation_service.start_task(
            model=model,
            prompt=prompt,
            first_frame=first_frame,
            last_frame=last_frame,
            first_frame_url=first_frame_url,
            last_frame_url=last_frame_url,
            reference_images=reference_images,
            reference_videos=reference_videos,
            reference_audios=reference_audios,
            reference_image_urls=reference_image_urls,
            reference_video_urls=reference_video_urls,
            reference_audio_urls=reference_audio_urls,
            ratio=ratio,
            duration=duration,
            resolution=resolution,
            seed=seed,
            generate_audio=generate_audio,
            watermark=watermark,
            camera_fixed=camera_fixed,
            return_last_frame=return_last_frame,
            service_tier=service_tier,
            execution_expires_after=execution_expires_after,
            callback_url=callback_url,
            safety_identifier=safety_identifier,
            audio_as_base64=audio_as_base64,
            poll_interval=poll_interval,
            owner_type="client",
            client_id=client.client_id,
            charge_cents=charge_points,
            charge_points=charge_points,
            task_id_override=task_id,
        )
        return PortalStartResponse(
            task_id=task_id,
            charge_points=charge_points,
            balance_points=client_snapshot.balance_points,
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/portal/tasks", response_model=ClientTaskListResponse)
def portal_list_tasks(authorization: str | None = Header(default=None)):
    client = _require_portal_user(authorization)
    items = [
        _build_client_task_view(task)
        for task in store.list()
        if task.owner_type == "client" and task.client_id == client.client_id and not task.deleted
    ]
    return ClientTaskListResponse(items=items, total=len(items))


@router.get("/portal/tasks/{task_id}", response_model=ClientTaskView)
def portal_get_task(task_id: str, authorization: str | None = Header(default=None)):
    client = _require_portal_user(authorization)
    task = store.get(task_id)
    if not task or task.owner_type != "client" or task.client_id != client.client_id:
        raise HTTPException(status_code=404, detail="任务不存在")
    return _build_client_task_view(task)


@router.get("/portal/wallet", response_model=WalletSummaryResponse)
def portal_wallet(authorization: str | None = Header(default=None)):
    client = _require_portal_user(authorization)
    public = reseller_service.get_client_public(client.client_id)
    if not public:
        raise HTTPException(status_code=404, detail="用户不存在")
    recent_orders = order_service.list_for_client(client.client_id)[:10]
    return WalletSummaryResponse(
        client=public,
        points_per_cny=settings.points_per_cny,
        presets=[20, 50, 100, 500],
        recent_orders=recent_orders,
    )


@router.get("/portal/orders", response_model=PaymentOrderListResponse)
def portal_orders(authorization: str | None = Header(default=None)):
    client = _require_portal_user(authorization)
    items = order_service.list_for_client(client.client_id)
    return PaymentOrderListResponse(items=items, total=len(items))


@router.post("/portal/orders", response_model=RechargeOrderResponse)
def portal_create_recharge_order(
    payload: CreateRechargeOrderRequest,
    authorization: str | None = Header(default=None),
):
    client = _require_portal_user(authorization)
    order = None
    try:
        order = order_service.create(client.client_id, payload.amount_yuan)
        payment_url = alipay_service.build_page_pay_url(
            out_trade_no=order.out_trade_no,
            total_amount=order.amount_yuan,
            subject=order.subject,
        )
        order_service.set_payment_url(order.order_id, payment_url)
        refreshed = order_service.get(order.order_id)
        return RechargeOrderResponse(
            order=order_service.public(refreshed or order),
            payment_url=payment_url,
        )
    except Exception as e:
        if order:
            order_service.delete(order.order_id)
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/portal/api-keys", response_model=ApiKeyListResponse)
def portal_api_keys(authorization: str | None = Header(default=None)):
    client = _require_portal_user(authorization)
    items = api_key_service.list_for_client(client.client_id)
    return ApiKeyListResponse(items=items, total=len(items))


@router.get("/portal/api-keys/{key_id}", response_model=CreateManagedApiKeyResponse)
def portal_get_api_key(
    key_id: str,
    authorization: str | None = Header(default=None),
):
    client = _require_portal_user(authorization)
    try:
        item = api_key_service.get_for_client(client.client_id, key_id, include_secret=True)
        return CreateManagedApiKeyResponse(item=item)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/portal/api-keys", response_model=CreateManagedApiKeyResponse)
def portal_create_api_key(
    payload: CreateManagedApiKeyRequest,
    authorization: str | None = Header(default=None),
):
    client = _require_portal_user(authorization)
    try:
        item = api_key_service.create_for_client(client.client_id, payload.name)
        return CreateManagedApiKeyResponse(item=item)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/portal/api-keys/{key_id}", response_model=ActionResponse)
def portal_delete_api_key(
    key_id: str,
    authorization: str | None = Header(default=None),
):
    client = _require_portal_user(authorization)
    try:
        api_key_service.delete_for_client(client.client_id, key_id)
        return ActionResponse(message="API Key 已删除")
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.patch("/portal/api-keys/{key_id}", response_model=CreateManagedApiKeyResponse)
def portal_update_api_key(
    key_id: str,
    payload: UpdateManagedApiKeyRequest,
    authorization: str | None = Header(default=None),
):
    client = _require_portal_user(authorization)
    try:
        item = api_key_service.rename_for_client(client.client_id, key_id, payload.name)
        return CreateManagedApiKeyResponse(item=item)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/payments/alipay/notify")
async def alipay_notify(request: Request):
    form = {key: value for key, value in (await request.form()).items()}
    if not alipay_service.verify_notify(form):
        return PlainTextResponse("failure", status_code=400)

    out_trade_no = form.get("out_trade_no", "")
    trade_status = form.get("trade_status", "")
    if trade_status not in {"TRADE_SUCCESS", "TRADE_FINISHED"}:
        return PlainTextResponse("success")

    order = order_service.get_by_out_trade_no(out_trade_no)
    if not order:
        return PlainTextResponse("failure", status_code=404)
    total_amount = str(form.get("total_amount") or "").strip()
    if total_amount and total_amount != f"{order.amount_yuan:.2f}":
        return PlainTextResponse("failure", status_code=400)
    if order.status != "paid":
        order = order_service.mark_paid(order.order_id, raw_notify=form)
        reseller_service.top_up(order.client_id, order.points, f"支付宝充值 {order.amount_yuan} 元")
    return PlainTextResponse("success")


@router.get("/payments/alipay/return")
def alipay_return():
    return RedirectResponse(url=f"{settings.site_url.rstrip('/')}/wallet.html?payment=success")


@router.post("/v3/contents/generations/tasks")
async def compatible_create_task(
    payload: dict = Body(...),
    authorization: str | None = Header(default=None),
):
    client = _require_client(authorization, None)
    model = str(payload.get("model") or "").strip()
    content = payload.get("content") or []
    duration = int(payload.get("duration") or 0)
    if not model:
        raise HTTPException(status_code=400, detail="model 不能为空")
    if not isinstance(content, list) or not content:
        raise HTTPException(status_code=400, detail="content 不能为空")
    if duration <= 0:
        raise HTTPException(status_code=400, detail="duration 必须大于 0")

    charge_points = reseller_service.points_for_duration(duration)
    try:
        reseller_service.ensure_balance(client.client_id, charge_points)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    prompt = ""
    for item in content:
        if isinstance(item, dict) and item.get("type") == "text":
            prompt = str(item.get("text") or "")
            break

    normalized_payload = dict(payload)
    if generation_service.is_seedance_20_family(model):
        normalized_payload.pop("service_tier", None)
    task_id = generation_service.start_task_with_payload(
        model=model,
        prompt=prompt,
        payload=normalized_payload,
        poll_interval=5,
        owner_type="client",
        client_id=client.client_id,
        charge_cents=charge_points,
        charge_points=charge_points,
    )
    return {"id": task_id}


@router.get("/v3/contents/generations/tasks/{task_id}")
def compatible_get_task(
    task_id: str,
    authorization: str | None = Header(default=None),
):
    client = _require_client(authorization, None)
    task = store.get(task_id)
    if not task or task.owner_type != "client" or task.client_id != client.client_id:
        raise HTTPException(status_code=404, detail="任务不存在")
    return _compatible_task_payload(task)


@router.get("/v3/contents/generations/tasks")
def compatible_list_tasks(
    authorization: str | None = Header(default=None),
):
    client = _require_client(authorization, None)
    items = [
        _compatible_task_payload(task)
        for task in store.list()
        if task.owner_type == "client" and task.client_id == client.client_id and not task.deleted
    ]
    return {"data": items}


@router.delete("/v3/contents/generations/tasks/{task_id}", response_class=HTMLResponse)
def compatible_delete_task(
    task_id: str,
    authorization: str | None = Header(default=None),
):
    client = _require_client(authorization, None)
    task = store.get(task_id)
    if not task or task.owner_type != "client" or task.client_id != client.client_id:
        raise HTTPException(status_code=404, detail="任务不存在")
    if task.ark_task_id:
        try:
            ark_service.delete_task(task.ark_task_id)
        except Exception:
            pass
    store.update(task_id, deleted=True, status="cancelled")
    return HTMLResponse(content=json.dumps({"id": task_id, "status": "cancelled"}), media_type="application/json")
