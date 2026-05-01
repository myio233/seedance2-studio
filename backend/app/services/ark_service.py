from __future__ import annotations

import json

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from app.config import settings


class ArkService:
    def __init__(self):
        self.base_url = settings.ark_base_url.rstrip("/")
        self.api_key = settings.ark_api_key

    def make_session(self) -> requests.Session:
        session = requests.Session()
        retry = Retry(
            total=5,
            connect=5,
            read=5,
            backoff_factor=1.2,
            status_forcelist=[429, 500, 502, 503, 504],
            allowed_methods=["GET", "POST", "DELETE"],
            raise_on_status=False,
        )
        adapter = HTTPAdapter(max_retries=retry, pool_connections=20, pool_maxsize=20)
        session.mount("http://", adapter)
        session.mount("https://", adapter)
        return session

    @property
    def headers(self) -> dict[str, str]:
        return {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_key}",
        }

    def _extract_error_text(self, resp: requests.Response) -> str:
        try:
            payload = resp.json()
            if isinstance(payload, dict):
                message = payload.get("message") or payload.get("error") or payload.get("detail")
                if message:
                    return str(message)
            return json.dumps(payload, ensure_ascii=False)
        except ValueError:
            text = resp.text.strip()
            return text or "(empty response body)"

    def _request_json(self, method: str, path: str, **kwargs):
        session = self.make_session()
        url = f"{self.base_url}{path}"
        resp = session.request(method, url, headers=self.headers, **kwargs)
        if not resp.ok:
            detail = self._extract_error_text(resp)
            raise RuntimeError(f"Ark API {method} {path} -> HTTP {resp.status_code}: {detail}")
        if not resp.text.strip():
            return {}
        return resp.json()

    def create_task(self, payload: dict):
        return self._request_json("POST", "/contents/generations/tasks", json=payload, timeout=(15, 120))

    def get_task(self, ark_task_id: str):
        return self._request_json("GET", f"/contents/generations/tasks/{ark_task_id}", timeout=(15, 120))

    def list_tasks(self, page_num: int = 1, page_size: int = 20, status: str | None = None, model: str | None = None, service_tier: str | None = None):
        params: dict[str, str | int] = {"page_num": page_num, "page_size": page_size}
        if status:
            params["filter.status"] = status
        if model:
            params["filter.model"] = model
        if service_tier:
            params["filter.service_tier"] = service_tier
        return self._request_json("GET", "/contents/generations/tasks", params=params, timeout=(15, 120))

    def delete_task(self, ark_task_id: str):
        return self._request_json("DELETE", f"/contents/generations/tasks/{ark_task_id}", timeout=(15, 120))


ark_service = ArkService()
