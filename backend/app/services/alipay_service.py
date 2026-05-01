from __future__ import annotations

import base64
import json
from datetime import datetime
from urllib.parse import urlencode

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

from app.config import settings


class AlipayService:
    def is_configured(self) -> bool:
        return bool(
            settings.alipay_app_id.strip()
            and settings.alipay_app_private_key.strip()
            and settings.alipay_public_key.strip()
        )

    def _normalize_pem(self, value: str, label: str) -> bytes:
        raw = (value or "").strip().replace("\r\n", "\n")
        if not raw:
            raise ValueError(f"缺少支付宝 {label} 配置。")
        if "\\n" in raw:
            raw = raw.replace("\\n", "\n")
        if "-----BEGIN " in raw:
            return f"{raw.rstrip()}\n".encode("utf-8")

        body = "".join(raw.split())
        lines = [body[index:index + 64] for index in range(0, len(body), 64)]
        pem = f"-----BEGIN {label}-----\n" + "\n".join(lines) + f"\n-----END {label}-----\n"
        return pem.encode("utf-8")

    def _load_private_key(self):
        return serialization.load_pem_private_key(
            self._normalize_pem(settings.alipay_app_private_key, "PRIVATE KEY"),
            password=None,
        )

    def _load_public_key(self):
        return serialization.load_pem_public_key(
            self._normalize_pem(settings.alipay_public_key, "PUBLIC KEY"),
        )

    def _sign(self, unsigned_string: str) -> str:
        signature = self._load_private_key().sign(
            unsigned_string.encode("utf-8"),
            padding.PKCS1v15(),
            hashes.SHA256(),
        )
        return base64.b64encode(signature).decode("utf-8")

    def _verify(self, unsigned_string: str, signature: str) -> bool:
        try:
            self._load_public_key().verify(
                base64.b64decode(signature.strip().replace(" ", "+")),
                unsigned_string.encode("utf-8"),
                padding.PKCS1v15(),
                hashes.SHA256(),
            )
            return True
        except (InvalidSignature, ValueError):
            return False

    def _ordered_sign_string(self, params: dict[str, str]) -> str:
        items = sorted((key, value) for key, value in params.items() if value is not None and value != "")
        return "&".join(f"{key}={value}" for key, value in items)

    def build_page_pay_url(self, *, out_trade_no: str, total_amount: int, subject: str) -> str:
        if not self.is_configured():
            raise ValueError("支付宝网页支付尚未配置，请先填写 ALIPAY_APP_ID / ALIPAY_APP_PRIVATE_KEY / ALIPAY_PUBLIC_KEY。")

        notify_url = f"{settings.site_url.rstrip('/')}{settings.alipay_notify_path}"
        return_url = f"{settings.site_url.rstrip('/')}{settings.alipay_return_path}"
        params = {
            "app_id": settings.alipay_app_id,
            "method": "alipay.trade.page.pay",
            "format": "JSON",
            "charset": "utf-8",
            "sign_type": "RSA2",
            "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "version": "1.0",
            "notify_url": notify_url,
            "return_url": return_url,
            "biz_content": json.dumps(
                {
                    "out_trade_no": out_trade_no,
                    "product_code": "FAST_INSTANT_TRADE_PAY",
                    "total_amount": f"{total_amount:.2f}",
                    "subject": subject,
                },
                ensure_ascii=False,
                separators=(",", ":"),
            ),
        }
        sign = self._sign(self._ordered_sign_string(params))
        params["sign"] = sign
        return f"{settings.alipay_gateway}?{urlencode(params)}"

    def verify_notify(self, payload: dict[str, str]) -> bool:
        if not self.is_configured():
            return False
        signature = payload.get("sign", "")
        if not signature:
            return False
        app_id = str(payload.get("app_id") or "").strip()
        if app_id and app_id != settings.alipay_app_id:
            return False
        params = {key: value for key, value in payload.items() if key not in {"sign", "sign_type"}}
        return self._verify(self._ordered_sign_string(params), signature)


alipay_service = AlipayService()
