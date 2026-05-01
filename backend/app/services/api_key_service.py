from __future__ import annotations

import json
import secrets
import threading
import time
import uuid
from pathlib import Path

from app.config import settings
from app.models.schemas import ManagedApiKeyPublic, ManagedApiKeyRecord


class ApiKeyService:
    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.RLock()
        self.items: dict[str, ManagedApiKeyRecord] = {}
        self._load()

    def _load(self):
        if not self.path.exists():
            self.items = {}
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            self.items = {key: ManagedApiKeyRecord.model_validate(value) for key, value in raw.items()}
        except Exception:
            self.items = {}

    def _save(self):
        payload = {key: value.model_dump() for key, value in self.items.items()}
        self.path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    def _preview(self, api_key: str) -> str:
        if len(api_key) <= 12:
            return api_key
        return f"{api_key[:8]}...{api_key[-4:]}"

    def _public(self, item: ManagedApiKeyRecord, include_secret: bool = False) -> ManagedApiKeyPublic:
        return ManagedApiKeyPublic(
            key_id=item.key_id,
            name=item.name,
            api_key_preview=self._preview(item.api_key),
            api_key=item.api_key if include_secret else None,
            enabled=item.enabled,
            created_at=item.created_at,
            updated_at=item.updated_at,
            last_used_at=item.last_used_at,
        )

    def list_for_client(self, client_id: str) -> list[ManagedApiKeyPublic]:
        with self.lock:
            items = [item for item in self.items.values() if item.client_id == client_id]
            items = sorted(items, key=lambda item: item.created_at, reverse=True)
            return [self._public(item) for item in items]

    def create_for_client(self, client_id: str, name: str) -> ManagedApiKeyPublic:
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("API Key 名称不能为空。")
        with self.lock:
            now = time.time()
            item = ManagedApiKeyRecord(
                key_id=uuid.uuid4().hex,
                client_id=client_id,
                name=clean_name,
                api_key=f"sd2_live_{secrets.token_urlsafe(24)}",
                created_at=now,
                updated_at=now,
            )
            self.items[item.key_id] = item
            self._save()
            return self._public(item, include_secret=True)

    def get_for_client(self, client_id: str, key_id: str, include_secret: bool = False) -> ManagedApiKeyPublic:
        with self.lock:
            item = self.items.get(key_id)
            if not item or item.client_id != client_id:
                raise ValueError("API Key 不存在。")
            return self._public(item, include_secret=include_secret)

    def delete_for_client(self, client_id: str, key_id: str):
        with self.lock:
            item = self.items.get(key_id)
            if not item or item.client_id != client_id:
                raise ValueError("API Key 不存在。")
            del self.items[key_id]
            self._save()

    def rename_for_client(self, client_id: str, key_id: str, name: str) -> ManagedApiKeyPublic:
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("API Key 名称不能为空。")
        with self.lock:
            item = self.items.get(key_id)
            if not item or item.client_id != client_id:
                raise ValueError("API Key 不存在。")
            item.name = clean_name
            item.updated_at = time.time()
            self._save()
            return self._public(item)

    def authenticate(self, api_key: str) -> ManagedApiKeyRecord | None:
        api_key = api_key.strip()
        if not api_key:
            return None
        with self.lock:
            for item in self.items.values():
                if item.enabled and secrets.compare_digest(item.api_key, api_key):
                    item.last_used_at = time.time()
                    item.updated_at = time.time()
                    self._save()
                    return item
        return None


api_key_service = ApiKeyService(settings.api_keys_db_path)
