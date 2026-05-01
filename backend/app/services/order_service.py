from __future__ import annotations

import json
import threading
import time
import uuid
from pathlib import Path

from app.config import settings
from app.models.schemas import PaymentOrderPublic, PaymentOrderRecord


class OrderService:
    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.RLock()
        self.orders: dict[str, PaymentOrderRecord] = {}
        self._load()

    def _load(self):
        if not self.path.exists():
            self.orders = {}
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            self.orders = {key: PaymentOrderRecord.model_validate(value) for key, value in raw.items()}
        except Exception:
            self.orders = {}

    def _save(self):
        payload = {key: value.model_dump() for key, value in self.orders.items()}
        self.path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    def _public(self, order: PaymentOrderRecord) -> PaymentOrderPublic:
        return PaymentOrderPublic(
            order_id=order.order_id,
            amount_yuan=order.amount_yuan,
            points=order.points,
            subject=order.subject,
            status=order.status,
            provider=order.provider,
            payment_url=order.payment_url,
            paid_at=order.paid_at,
            created_at=order.created_at,
            updated_at=order.updated_at,
        )

    def list_for_client(self, client_id: str) -> list[PaymentOrderPublic]:
        with self.lock:
            items = [item for item in self.orders.values() if item.client_id == client_id]
            items = sorted(items, key=lambda item: item.created_at, reverse=True)
            return [self._public(item) for item in items]

    def create(self, client_id: str, amount_yuan: int) -> PaymentOrderRecord:
        if amount_yuan <= 0:
            raise ValueError("充值金额必须大于 0。")
        now = time.time()
        order_id = uuid.uuid4().hex
        out_trade_no = f"YE97{int(now)}{uuid.uuid4().hex[:8].upper()}"
        order = PaymentOrderRecord(
            order_id=order_id,
            client_id=client_id,
            amount_yuan=amount_yuan,
            points=amount_yuan * settings.points_per_cny,
            subject=f"{settings.smtp_from_name or 'Seedance Studio'} 视频积分充值 {amount_yuan} 元",
            out_trade_no=out_trade_no,
            created_at=now,
            updated_at=now,
        )
        with self.lock:
            self.orders[order_id] = order
            self._save()
        return order

    def get(self, order_id: str) -> PaymentOrderRecord | None:
        with self.lock:
            return self.orders.get(order_id)

    def get_by_out_trade_no(self, out_trade_no: str) -> PaymentOrderRecord | None:
        with self.lock:
            for item in self.orders.values():
                if item.out_trade_no == out_trade_no:
                    return item
        return None

    def set_payment_url(self, order_id: str, payment_url: str):
        with self.lock:
            order = self.orders[order_id]
            order.payment_url = payment_url
            order.updated_at = time.time()
            self._save()

    def mark_paid(self, order_id: str, raw_notify: dict | None = None) -> PaymentOrderRecord:
        with self.lock:
            order = self.orders[order_id]
            if order.status == "paid":
                return order
            order.status = "paid"
            order.paid_at = time.time()
            order.updated_at = time.time()
            order.raw_notify = raw_notify
            self._save()
            return order

    def public(self, order: PaymentOrderRecord) -> PaymentOrderPublic:
        return self._public(order)

    def delete(self, order_id: str):
        with self.lock:
            self.orders.pop(order_id, None)
            self._save()


order_service = OrderService(settings.orders_db_path)
