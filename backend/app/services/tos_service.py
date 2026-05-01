from __future__ import annotations

import os
import threading
import uuid
from pathlib import Path
from urllib.parse import urlparse

import tos
from tos import HttpMethodType
from tos.models2 import CORSRule

from app.config import settings


class TosService:
    def __init__(self):
        self.lock = threading.RLock()
        self.browser_cors_ready = False
        self.client = tos.TosClientV2(
            settings.tos_access_key,
            settings.tos_secret_key,
            settings.tos_endpoint,
            settings.tos_region,
        )

    def _browser_origins(self) -> list[str]:
        origins: set[str] = set()
        site = urlparse(settings.site_url.strip())
        if site.scheme and site.netloc:
            origins.add(f"{site.scheme}://{site.netloc}")
            origins.add(f"http://{site.netloc}")
            origins.add(f"https://{site.netloc}")
        if settings.frontend_origin.strip() and settings.frontend_origin.strip() != "*":
            origins.add(settings.frontend_origin.strip())
        origins.add("http://127.0.0.1:5622")
        origins.add("http://localhost:5622")
        return sorted(origin for origin in origins if origin)

    def ensure_browser_upload_cors(self):
        if self.browser_cors_ready:
            return
        with self.lock:
            if self.browser_cors_ready:
                return

            desired_rule = CORSRule(
                allowed_origins=self._browser_origins(),
                allowed_methods=["GET", "HEAD", "PUT"],
                allowed_headers=["*"],
                expose_headers=["ETag", "x-tos-request-id"],
                max_age_seconds=3600,
                response_vary=True,
            )

            existing_rules: list[CORSRule] = []
            try:
                current = self.client.get_bucket_cors(settings.tos_bucket)
                existing_rules = list(getattr(current, "cors_rules", []) or [])
            except Exception:
                existing_rules = []

            def rule_signature(rule: CORSRule) -> tuple:
                return (
                    tuple(sorted(rule.allowed_origins or [])),
                    tuple(sorted(rule.allowed_methods or [])),
                    tuple(sorted(rule.allowed_headers or [])),
                    tuple(sorted(rule.expose_headers or [])),
                    int(rule.max_age_seconds or 0),
                    bool(rule.response_vary),
                )

            rules = existing_rules[:]
            if rule_signature(desired_rule) not in {rule_signature(rule) for rule in existing_rules}:
                rules.append(desired_rule)
                self.client.put_bucket_cors(settings.tos_bucket, cors_rule=rules)

            self.browser_cors_ready = True

    def create_browser_upload_ticket(
        self,
        filename: str,
        *,
        prefix: str = "seedance-input",
        upload_expires: int = 1800,
        file_expires: int = 86400,
    ) -> dict[str, str | int]:
        self.ensure_browser_upload_cors()
        ext = Path(filename or "asset.bin").suffix.lower() or ".bin"
        object_key = f"{prefix}/{uuid.uuid4().hex}{ext}"
        upload_pre = self.client.pre_signed_url(
            http_method=HttpMethodType.Http_Method_Put,
            bucket=settings.tos_bucket,
            key=object_key,
            expires=upload_expires,
        )
        file_pre = self.client.pre_signed_url(
            http_method=HttpMethodType.Http_Method_Get,
            bucket=settings.tos_bucket,
            key=object_key,
            expires=file_expires,
        )
        upload_url = getattr(upload_pre, "signed_url", None) or getattr(upload_pre, "url", None) or str(upload_pre)
        file_url = getattr(file_pre, "signed_url", None) or getattr(file_pre, "url", None) or str(file_pre)
        return {
            "upload_url": upload_url,
            "file_url": file_url,
            "object_key": object_key,
            "expires_in": upload_expires,
        }

    def upload_and_sign(self, local_path: str | Path, prefix: str = "seedance-input") -> str:
        local_path = Path(local_path)
        ext = local_path.suffix.lower() or ".bin"
        object_key = f"{prefix}/{uuid.uuid4().hex}{ext}"
        self.client.upload_file(settings.tos_bucket, object_key, str(local_path))
        pre = self.client.pre_signed_url(
            http_method=HttpMethodType.Http_Method_Get,
            bucket=settings.tos_bucket,
            key=object_key,
            expires=3600,
        )
        if isinstance(pre, str):
            return pre
        if hasattr(pre, "signed_url"):
            return pre.signed_url
        if hasattr(pre, "url"):
            return pre.url
        raise RuntimeError(f"无法解析预签名 URL: {pre}")


tos_service = TosService()
