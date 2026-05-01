from __future__ import annotations

import hashlib
import json
import secrets
import threading
import time
import uuid
from pathlib import Path

from app.config import settings
from app.models.schemas import ClientAccount, ClientPublicView, LedgerEntry


class ResellerService:
    def __init__(self, clients_path: Path, ledger_path: Path):
        self.clients_path = clients_path
        self.ledger_path = ledger_path
        self.lock = threading.RLock()
        self.clients: dict[str, ClientAccount] = {}
        self.ledger: list[LedgerEntry] = []
        self._load()

    def _load(self):
        if self.clients_path.exists():
            try:
                raw_clients = json.loads(self.clients_path.read_text(encoding="utf-8"))
                self.clients = {k: ClientAccount.model_validate(v) for k, v in raw_clients.items()}
            except Exception:
                self.clients = {}

        if self.ledger_path.exists():
            try:
                raw_ledger = json.loads(self.ledger_path.read_text(encoding="utf-8"))
                self.ledger = [LedgerEntry.model_validate(item) for item in raw_ledger]
            except Exception:
                self.ledger = []

    def _save(self):
        clients_payload = {k: v.model_dump() for k, v in self.clients.items()}
        self.clients_path.write_text(json.dumps(clients_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        ledger_payload = [item.model_dump() for item in self.ledger]
        self.ledger_path.write_text(json.dumps(ledger_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    def _public(self, client: ClientAccount) -> ClientPublicView:
        return ClientPublicView(
            client_id=client.client_id,
            name=client.name,
            email=client.email,
            enabled=client.enabled,
            balance_cents=client.balance_cents,
            balance_points=client.balance_points,
            note=client.note,
            created_at=client.created_at,
            updated_at=client.updated_at,
        )

    def _is_portal_user(self, client: ClientAccount) -> bool:
        return bool(client.email.strip())

    def _hash_password(self, password: str, salt: str) -> str:
        return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()

    def _issue_portal_token(self, client: ClientAccount) -> str:
        client.auth_token = f"portal_{secrets.token_urlsafe(24)}"
        client.auth_token_created_at = time.time()
        client.updated_at = time.time()
        return client.auth_token

    def _find_by_email(self, email: str) -> ClientAccount | None:
        normalized = email.strip().lower()
        for client in self.clients.values():
            if client.email.strip().lower() == normalized:
                return client
        return None

    def _find_by_name(self, name: str) -> ClientAccount | None:
        normalized = name.strip().lower()
        for client in self.clients.values():
            if client.name.strip().lower() == normalized:
                return client
        return None

    def _append_ledger(
        self,
        client_id: str,
        kind: str,
        amount_cents: int,
        balance_after_cents: int,
        description: str,
        task_id: str | None = None,
    ) -> LedgerEntry:
        entry = LedgerEntry(
            ledger_id=uuid.uuid4().hex,
            client_id=client_id,
            task_id=task_id,
            kind=kind,
            amount_cents=amount_cents,
            balance_after_cents=balance_after_cents,
            amount_points=amount_cents,
            balance_after_points=balance_after_cents,
            description=description,
            created_at=time.time(),
        )
        self.ledger.append(entry)
        return entry

    def create_client(self, name: str, initial_balance_cents: int = 0, note: str = "") -> tuple[ClientPublicView, str]:
        with self.lock:
            now = time.time()
            client = ClientAccount(
                client_id=uuid.uuid4().hex,
                name=name.strip(),
                email="",
                api_key=f"sd2_{secrets.token_urlsafe(24)}",
                balance_cents=max(0, initial_balance_cents),
                balance_points=max(0, initial_balance_cents),
                note=note.strip(),
                created_at=now,
                updated_at=now,
            )
            self.clients[client.client_id] = client
            if initial_balance_cents > 0:
                self._append_ledger(
                    client_id=client.client_id,
                    kind="topup",
                    amount_cents=initial_balance_cents,
                    balance_after_cents=client.balance_cents,
                    description="创建客户初始充值",
                )
            self._save()
            return self._public(client), client.api_key

    def authenticate(self, api_key: str) -> ClientAccount | None:
        api_key = api_key.strip()
        if not api_key:
            return None
        with self.lock:
            for client in self.clients.values():
                if client.enabled and secrets.compare_digest(client.api_key, api_key):
                    return client
        return None

    def list_clients(self, portal_only: bool = False) -> list[ClientPublicView]:
        with self.lock:
            items = self.clients.values()
            if portal_only:
                items = [item for item in items if self._is_portal_user(item)]
            items = sorted(items, key=lambda item: item.created_at, reverse=True)
            return [self._public(item) for item in items]

    def get_client_public(self, client_id: str) -> ClientPublicView | None:
        with self.lock:
            client = self.clients.get(client_id)
            return self._public(client) if client else None

    def get_client(self, client_id: str) -> ClientAccount | None:
        with self.lock:
            return self.clients.get(client_id)

    def get_portal_user_by_email(self, email: str) -> ClientPublicView | None:
        clean_email = email.strip().lower()
        with self.lock:
            client = self._find_by_email(clean_email)
            if not client or not self._is_portal_user(client):
                return None
            return self._public(client)

    def ensure_balance(self, client_id: str, amount_cents: int) -> ClientPublicView:
        if amount_cents < 0:
            raise ValueError("校验金额不能为负数。")
        with self.lock:
            client = self.clients.get(client_id)
            if not client:
                raise ValueError("客户不存在。")
            if not client.enabled:
                raise ValueError("客户已被禁用。")
            if client.balance_cents < amount_cents:
                raise ValueError("积分不足。")
            return self._public(client)

    def register_portal_user(self, name: str, email: str, password: str) -> tuple[ClientPublicView, str]:
        clean_name = name.strip()
        clean_email = email.strip().lower()
        if not clean_name:
            raise ValueError("用户名不能为空。")
        if len(clean_name) < 2:
            raise ValueError("用户名至少 2 位。")
        if "@" not in clean_email:
            raise ValueError("邮箱格式不正确。")
        if len(password) < 6:
            raise ValueError("密码至少 6 位。")

        with self.lock:
            if self._find_by_name(clean_name):
                raise ValueError("该用户名已被使用。")
            if self._find_by_email(clean_email):
                raise ValueError("该邮箱已注册。")
            now = time.time()
            salt = secrets.token_hex(16)
            client = ClientAccount(
                client_id=uuid.uuid4().hex,
                name=clean_name,
                email=clean_email,
                api_key=f"sd2_{secrets.token_urlsafe(24)}",
                enabled=True,
                balance_cents=0,
                balance_points=0,
                note="portal-user",
                password_salt=salt,
                password_hash=self._hash_password(password, salt),
                created_at=now,
                updated_at=now,
            )
            token = self._issue_portal_token(client)
            self.clients[client.client_id] = client
            self._save()
            return self._public(client), token

    def register_portal_user_with_code(self, name: str, email: str) -> tuple[ClientPublicView, str]:
        clean_name = name.strip()
        clean_email = email.strip().lower()
        if not clean_name:
            raise ValueError("用户名不能为空。")
        if "@" not in clean_email:
            raise ValueError("邮箱格式不正确。")

        with self.lock:
            if self._find_by_email(clean_email):
                raise ValueError("该邮箱已注册，请直接登录。")
            now = time.time()
            client = ClientAccount(
                client_id=uuid.uuid4().hex,
                name=clean_name,
                email=clean_email,
                api_key=f"sd2_{secrets.token_urlsafe(24)}",
                enabled=True,
                balance_cents=0,
                balance_points=0,
                note="portal-user",
                created_at=now,
                updated_at=now,
            )
            token = self._issue_portal_token(client)
            self.clients[client.client_id] = client
            self._save()
            return self._public(client), token

    def login_portal_user(self, account: str, password: str) -> tuple[ClientPublicView, str]:
        identifier = account.strip()
        normalized = identifier.lower()
        if not identifier:
            raise ValueError("请输入用户名或邮箱。")
        with self.lock:
            client = self._find_by_email(normalized) if "@" in normalized else self._find_by_name(normalized)
            if not client:
                raise ValueError("账号不存在。")
            if not client.enabled:
                raise ValueError("账号已被禁用。")
            if not client.password_hash or not client.password_salt:
                raise ValueError("该账号未启用密码登录。")
            hashed = self._hash_password(password, client.password_salt)
            if not secrets.compare_digest(hashed, client.password_hash):
                raise ValueError("密码错误。")
            self._issue_portal_token(client)
            self._save()
            return self._public(client), client.auth_token

    def login_portal_user_with_code(self, email: str) -> tuple[ClientPublicView, str]:
        clean_email = email.strip().lower()
        with self.lock:
            client = self._find_by_email(clean_email)
            if not client:
                raise ValueError("账号不存在，请先注册。")
            if not client.enabled:
                raise ValueError("账号已被禁用。")
            self._issue_portal_token(client)
            self._save()
            return self._public(client), client.auth_token

    def authenticate_portal_token(self, token: str) -> ClientAccount | None:
        token = token.strip()
        if not token:
            return None
        with self.lock:
            for client in self.clients.values():
                if client.enabled and client.auth_token and secrets.compare_digest(client.auth_token, token):
                    return client
        return None

    def update_client(self, client_id: str, name: str | None = None, note: str | None = None, enabled: bool | None = None) -> ClientPublicView:
        with self.lock:
            client = self.clients.get(client_id)
            if not client:
                raise ValueError("客户不存在。")
            if name is not None:
                client.name = name.strip()
            if note is not None:
                client.note = note.strip()
            if enabled is not None:
                client.enabled = enabled
            client.updated_at = time.time()
            self._save()
            return self._public(client)

    def regenerate_api_key(self, client_id: str) -> tuple[ClientPublicView, str]:
        with self.lock:
            client = self.clients.get(client_id)
            if not client:
                raise ValueError("客户不存在。")
            client.api_key = f"sd2_{secrets.token_urlsafe(24)}"
            client.updated_at = time.time()
            self._save()
            return self._public(client), client.api_key

    def top_up(self, client_id: str, amount_cents: int, note: str = "") -> ClientPublicView:
        if amount_cents <= 0:
            raise ValueError("充值金额必须大于 0。")
        with self.lock:
            client = self.clients.get(client_id)
            if not client:
                raise ValueError("客户不存在。")
            client.balance_cents += amount_cents
            client.balance_points += amount_cents
            client.updated_at = time.time()
            self._append_ledger(
                client_id=client_id,
                kind="topup",
                amount_cents=amount_cents,
                balance_after_cents=client.balance_cents,
                description=note.strip() or "管理员充值",
            )
            self._save()
            return self._public(client)

    def charge_task(self, client_id: str, task_id: str, amount_cents: int, description: str) -> ClientPublicView:
        if amount_cents < 0:
            raise ValueError("扣费金额不能为负数。")
        with self.lock:
            client = self.clients.get(client_id)
            if not client:
                raise ValueError("客户不存在。")
            if not client.enabled:
                raise ValueError("客户已被禁用。")
            if client.balance_cents < amount_cents:
                raise ValueError("积分不足。")
            client.balance_cents -= amount_cents
            client.balance_points -= amount_cents
            client.updated_at = time.time()
            self._append_ledger(
                client_id=client_id,
                task_id=task_id,
                kind="task_charge",
                amount_cents=-amount_cents,
                balance_after_cents=client.balance_cents,
                description=description,
            )
            self._save()
            return self._public(client)

    def refund(self, client_id: str, amount_cents: int, description: str, task_id: str | None = None) -> ClientPublicView:
        if amount_cents <= 0:
            raise ValueError("退款金额必须大于 0。")
        with self.lock:
            client = self.clients.get(client_id)
            if not client:
                raise ValueError("客户不存在。")
            client.balance_cents += amount_cents
            client.balance_points += amount_cents
            client.updated_at = time.time()
            self._append_ledger(
                client_id=client_id,
                task_id=task_id,
                kind="refund",
                amount_cents=amount_cents,
                balance_after_cents=client.balance_cents,
                description=description,
            )
            self._save()
            return self._public(client)

    def list_ledger(self, client_id: str | None = None, portal_only: bool = False) -> list[LedgerEntry]:
        with self.lock:
            items = self.ledger
            if client_id:
                items = [entry for entry in items if entry.client_id == client_id]
            if portal_only:
                items = [
                    entry for entry in items
                    if (client := self.clients.get(entry.client_id)) and self._is_portal_user(client)
                ]
            return sorted(items, key=lambda entry: entry.created_at, reverse=True)

    def price_for_model(self, model: str) -> int:
        normalized = model.lower()
        if "2-0-fast" in normalized or "2.0-fast" in normalized or "seedance-2-0-fast" in normalized:
            return settings.price_seedance_20_fast_cents
        if "2-0" in normalized or "2.0" in normalized or "seedance-2" in normalized:
            return settings.price_seedance_20_cents
        if "1-5-pro" in normalized or "1.5-pro" in normalized or "1-5" in normalized:
            return settings.price_seedance_15_pro_cents
        return settings.price_default_cents

    def points_for_duration(self, duration: int) -> int:
        if duration <= 0:
            raise ValueError("视频时长必须大于 0 秒。")
        return duration * 10


reseller_service = ResellerService(settings.clients_db_path, settings.ledger_db_path)
