from __future__ import annotations

import secrets
import smtplib
import threading
import time
from email.message import EmailMessage

from app.config import settings


class EmailCodeService:
    def __init__(self):
        self.lock = threading.RLock()
        self.codes: dict[str, dict[str, float | int | str]] = {}
        self.delivery_errors: dict[str, str] = {}

    def _normalize_email(self, email: str) -> str:
        clean = email.strip().lower()
        if "@" not in clean:
            raise ValueError("邮箱格式不正确。")
        return clean

    def _ensure_enabled(self):
        if not settings.smtp_host or not settings.smtp_user or not settings.smtp_password:
            raise ValueError("邮件服务未配置，请先填写 SMTP_HOST、SMTP_USER、SMTP_PASSWORD。")

    def _send_mail(self, to_email: str, subject: str, text: str):
        self._ensure_enabled()
        msg = EmailMessage()
        from_email = settings.smtp_from_email.strip() or settings.smtp_user.strip()
        msg["From"] = f"{settings.smtp_from_name} <{from_email}>"
        msg["To"] = to_email
        msg["Subject"] = subject
        msg.set_content(text)

        if settings.smtp_use_ssl:
            with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=20) as server:
                server.login(settings.smtp_user, settings.smtp_password)
                server.send_message(msg)
            return

        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as server:
            server.ehlo()
            if settings.smtp_use_tls:
                server.starttls()
                server.ehlo()
            server.login(settings.smtp_user, settings.smtp_password)
            server.send_message(msg)

    def _send_mail_async(self, clean_email: str, subject: str, body: str):
        try:
            self._send_mail(clean_email, subject, body)
            with self.lock:
                self.delivery_errors.pop(clean_email, None)
        except Exception as exc:
            with self.lock:
                self.codes.pop(clean_email, None)
                self.delivery_errors[clean_email] = str(exc)

    def send_code(self, email: str, purpose: str):
        self._ensure_enabled()
        clean_email = self._normalize_email(email)
        now = time.time()
        with self.lock:
            existing = self.codes.get(clean_email)
            if existing:
                last_sent_at = float(existing.get("sent_at", 0))
                wait_seconds = settings.email_code_resend_seconds - int(now - last_sent_at)
                if wait_seconds > 0:
                    raise ValueError(f"发送过于频繁，请 {wait_seconds} 秒后重试。")

            code = f"{secrets.randbelow(1_000_000):06d}"
            self.codes[clean_email] = {
                "purpose": purpose,
                "code": code,
                "sent_at": now,
                "expires_at": now + settings.email_code_expire_seconds,
                "nonce": secrets.token_hex(8),
            }

        action_text = "登录" if purpose == "login" else "注册"
        sender_name = settings.smtp_from_name.strip() or "Seedance Studio"
        subject = f"{sender_name} {action_text}验证码"
        body = (
            f"你好，\n\n"
            f"你的 {sender_name} {action_text}验证码为：{code}\n"
            f"验证码 {settings.email_code_expire_seconds // 60} 分钟内有效。\n"
            f"如果这不是你的操作，请忽略本邮件。\n"
        )
        thread = threading.Thread(
            target=self._send_mail_async,
            args=(clean_email, subject, body),
            daemon=True,
        )
        thread.start()

    def verify_code(self, email: str, code: str, purpose: str):
        clean_email = self._normalize_email(email)
        clean_code = code.strip()
        if len(clean_code) != 6 or not clean_code.isdigit():
            raise ValueError("验证码应为 6 位数字。")

        with self.lock:
            item = self.codes.get(clean_email)
            if not item:
                raise ValueError("验证码不存在或已失效，请重新发送。")
            if item.get("purpose") != purpose:
                raise ValueError("验证码用途不匹配，请重新发送。")
            if time.time() > float(item.get("expires_at", 0)):
                self.codes.pop(clean_email, None)
                raise ValueError("验证码已过期，请重新发送。")
            if not secrets.compare_digest(str(item.get("code", "")), clean_code):
                raise ValueError("验证码错误。")
            self.codes.pop(clean_email, None)


email_code_service = EmailCodeService()
