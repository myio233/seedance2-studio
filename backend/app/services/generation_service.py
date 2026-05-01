from __future__ import annotations

import mimetypes
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import requests
from fastapi import UploadFile

from app.config import settings
from app.models.schemas import TaskRecord
from app.services.ark_service import ark_service
from app.services.reseller_service import reseller_service
from app.services.store import store
from app.services.tos_service import tos_service


SUPPORTED_IMAGE_ROLES = {"first_frame", "last_frame", "reference_image"}
SUPPORTED_VIDEO_ROLE = "reference_video"
SUPPORTED_AUDIO_ROLE = "reference_audio"


class GenerationService:
    def _has_media_input(self, item: UploadFile | Path | str | None) -> bool:
        if not item:
            return False
        if isinstance(item, Path):
            return True
        if isinstance(item, str):
            return bool(item.strip())
        return bool(getattr(item, "filename", None))

    def _clean_remote_inputs(self, items: list[str] | None) -> list[str]:
        return [item.strip() for item in (items or []) if str(item).strip()]

    def is_seedance_20_family(self, model: str) -> bool:
        normalized = model.lower()
        return "2-0" in normalized or "2.0" in normalized or "seedance-2" in normalized

    def uses_image_to_video_mode(
        self,
        first_frame: UploadFile | Path | str | None,
        last_frame: UploadFile | Path | str | None,
        reference_images: list[UploadFile | Path | str],
        reference_videos: list[UploadFile | Path | str],
    ) -> bool:
        has_first = self._has_media_input(first_frame)
        has_last = self._has_media_input(last_frame)
        has_image_refs = any(self._has_media_input(item) for item in reference_images)
        has_video_refs = any(self._has_media_input(item) for item in reference_videos)
        return (has_first or has_last or has_image_refs) and not has_video_refs

    def save_upload(self, file: UploadFile, task_id: str, prefix: str) -> Path:
        ext = Path(file.filename or "asset.bin").suffix or ".bin"
        path = settings.uploads_dir / f"{task_id}_{prefix}_{uuid.uuid4().hex}{ext}"
        with path.open("wb") as f:
            shutil.copyfileobj(file.file, f)
        return path

    def build_data_url(self, path: Path) -> str:
        import base64
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        encoded = base64.b64encode(path.read_bytes()).decode("utf-8")
        return f"data:{mime};base64,{encoded}"

    def build_content(
        self,
        task_id: str,
        prompt: str,
        first_frame: Path | str | None,
        last_frame: Path | str | None,
        reference_images: list[Path | str],
        reference_videos: list[Path | str],
        reference_audios: list[Path | str],
        audio_as_base64: bool,
    ) -> list[dict[str, Any]]:
        content: list[dict[str, Any]] = []
        if prompt.strip():
            content.append({"type": "text", "text": prompt.strip()})

        if first_frame and last_frame and reference_images:
            raise ValueError("首尾帧场景与参考图场景互斥，请二选一。")

        if first_frame:
            if isinstance(first_frame, Path):
                store.append_log(task_id, "上传首帧到 TOS...")
                url = tos_service.upload_and_sign(first_frame)
            else:
                url = first_frame.strip()
                store.append_log(task_id, "首帧已使用浏览器直传地址")
            content.append({"type": "image_url", "image_url": {"url": url}, "role": "first_frame"})

        if last_frame:
            if isinstance(last_frame, Path):
                store.append_log(task_id, "上传尾帧到 TOS...")
                url = tos_service.upload_and_sign(last_frame)
            else:
                url = last_frame.strip()
                store.append_log(task_id, "尾帧已使用浏览器直传地址")
            content.append({"type": "image_url", "image_url": {"url": url}, "role": "last_frame"})

        for i, path in enumerate(reference_images, start=1):
            if isinstance(path, Path):
                store.append_log(task_id, f"上传参考图 {i} 到 TOS...")
                url = tos_service.upload_and_sign(path)
            else:
                url = path.strip()
                store.append_log(task_id, f"参考图 {i} 已使用浏览器直传地址")
            content.append({"type": "image_url", "image_url": {"url": url}, "role": "reference_image"})

        for i, path in enumerate(reference_videos, start=1):
            if isinstance(path, Path):
                store.append_log(task_id, f"上传参考视频 {i} 到 TOS...")
                url = tos_service.upload_and_sign(path)
            else:
                url = path.strip()
                store.append_log(task_id, f"参考视频 {i} 已使用浏览器直传地址")
            content.append({"type": "video_url", "video_url": {"url": url}, "role": "reference_video"})

        for i, path in enumerate(reference_audios, start=1):
            store.append_log(task_id, f"处理参考音频 {i}...")
            if isinstance(path, Path) and audio_as_base64 and path.stat().st_size <= 10 * 1024 * 1024:
                url_or_data = self.build_data_url(path)
                store.append_log(task_id, f"参考音频 {i} 采用 Base64 直传")
            elif isinstance(path, Path):
                url_or_data = tos_service.upload_and_sign(path)
                store.append_log(task_id, f"参考音频 {i} 已上传到 TOS")
            else:
                url_or_data = path.strip()
                store.append_log(task_id, f"参考音频 {i} 已使用浏览器直传地址")
            content.append({"type": "audio_url", "audio_url": {"url": url_or_data}, "role": "reference_audio"})

        has_media = any(item["type"] != "text" for item in content)
        if not has_media and not prompt.strip():
            raise ValueError("至少需要提供文本或媒体素材。")
        return content

    def validate_inputs(
        self,
        model: str,
        first_frame: UploadFile | None,
        last_frame: UploadFile | None,
        first_frame_url: str | None,
        last_frame_url: str | None,
        reference_images: list[UploadFile],
        reference_videos: list[UploadFile],
        reference_audios: list[UploadFile],
        reference_image_urls: list[str],
        reference_video_urls: list[str],
        reference_audio_urls: list[str],
        service_tier: str,
    ):
        is_seedance_20 = self.is_seedance_20_family(model)
        has_first_upload = bool(first_frame and first_frame.filename)
        has_last_upload = bool(last_frame and last_frame.filename)
        has_first = has_first_upload or bool((first_frame_url or "").strip())
        has_last = has_last_upload or bool((last_frame_url or "").strip())
        image_refs = [f for f in reference_images if f.filename] + self._clean_remote_inputs(reference_image_urls)
        video_refs = [f for f in reference_videos if f.filename] + self._clean_remote_inputs(reference_video_urls)
        audio_refs = [f for f in reference_audios if f.filename] + self._clean_remote_inputs(reference_audio_urls)
        has_reference_media = bool(image_refs or video_refs or audio_refs)

        if has_first_upload and (first_frame_url or "").strip():
            raise ValueError("首帧请只保留一种输入方式。")

        if has_last_upload and (last_frame_url or "").strip():
            raise ValueError("尾帧请只保留一种输入方式。")

        if has_last and not has_first:
            raise ValueError("尾帧模式必须同时提供首帧图片。")

        if (has_first or has_last) and has_reference_media:
            raise ValueError("首帧/首尾帧模式与参考图/视频/音频模式互斥，不能混用。")

        if audio_refs and not (image_refs or video_refs):
            raise ValueError("参考音频不能单独输入，至少需要搭配一张参考图或一个参考视频。")

        if len(image_refs) > 9:
            raise ValueError("参考图最多支持 9 张。")

        if len(video_refs) > 3:
            raise ValueError("参考视频最多支持 3 个。")

        if len(audio_refs) > 3:
            raise ValueError("参考音频最多支持 3 个。")

        if image_refs and not is_seedance_20:
            raise ValueError("当前项目中的参考图模式仅支持 Seedance 2.0 / 2.0 fast。")

        if (video_refs or audio_refs) and not is_seedance_20:
            raise ValueError("参考视频和参考音频仅支持 Seedance 2.0 / 2.0 fast。")

        if service_tier == "flex" and is_seedance_20:
            raise ValueError("Seedance 2.0 / 2.0 fast 不支持 flex 离线推理。")

    def validate_payload(self, model: str, duration: int, resolution: str, camera_fixed: bool):
        if self.is_seedance_20_family(model):
            if resolution == "1080p":
                raise ValueError("Seedance 2.0 / 2.0 fast 不支持 1080p。")
            if duration not in list(range(4, 16)) + [-1]:
                raise ValueError("Seedance 2.0 / 2.0 fast 的 duration 仅支持 4~15 或 -1。")
            if camera_fixed:
                raise ValueError("文档注明 Seedance 2.0 / 2.0 fast 暂不支持 camera_fixed。")

    def start_task(
        self,
        model: str,
        prompt: str,
        first_frame: UploadFile | None,
        last_frame: UploadFile | None,
        reference_images: list[UploadFile],
        reference_videos: list[UploadFile],
        reference_audios: list[UploadFile],
        ratio: str,
        duration: int,
        resolution: str,
        seed: int,
        generate_audio: bool,
        watermark: bool,
        camera_fixed: bool,
        return_last_frame: bool,
        service_tier: str,
        execution_expires_after: int,
        callback_url: str | None,
        safety_identifier: str | None,
        audio_as_base64: bool,
        poll_interval: int,
        first_frame_url: str | None = None,
        last_frame_url: str | None = None,
        reference_image_urls: list[str] | None = None,
        reference_video_urls: list[str] | None = None,
        reference_audio_urls: list[str] | None = None,
        owner_type: str = "local",
        client_id: str | None = None,
        charge_cents: int = 0,
        charge_points: int = 0,
        task_id_override: str | None = None,
    ) -> str:
        self.validate_inputs(
            model=model,
            first_frame=first_frame,
            last_frame=last_frame,
            first_frame_url=first_frame_url,
            last_frame_url=last_frame_url,
            reference_images=reference_images,
            reference_videos=reference_videos,
            reference_audios=reference_audios,
            reference_image_urls=reference_image_urls or [],
            reference_video_urls=reference_video_urls or [],
            reference_audio_urls=reference_audio_urls or [],
            service_tier=service_tier,
        )
        self.validate_payload(model, duration, resolution, camera_fixed)
        task_id = task_id_override or uuid.uuid4().hex
        now = time.time()
        needs_billing = owner_type == "client" and bool(client_id) and (charge_points > 0 or charge_cents > 0)
        record = TaskRecord(
            task_id=task_id,
            model=model,
            owner_type=owner_type,
            client_id=client_id,
            charge_cents=charge_cents,
            charge_points=charge_points,
            billing_status="pending" if needs_billing else "not_applicable",
            prompt=prompt,
            created_at=now,
            updated_at=now,
            request_payload={},
        )
        store.create(record)

        first_path = self.save_upload(first_frame, task_id, "first") if first_frame else None
        last_path = self.save_upload(last_frame, task_id, "last") if last_frame else None
        ref_image_paths = [self.save_upload(f, task_id, f"refimg{i}") for i, f in enumerate(reference_images, start=1) if f.filename]
        ref_video_paths = [self.save_upload(f, task_id, f"refvideo{i}") for i, f in enumerate(reference_videos, start=1) if f.filename]
        ref_audio_paths = [self.save_upload(f, task_id, f"refaudio{i}") for i, f in enumerate(reference_audios, start=1) if f.filename]
        cleaned_first_frame_url = (first_frame_url or "").strip() or None
        cleaned_last_frame_url = (last_frame_url or "").strip() or None
        cleaned_reference_image_urls = self._clean_remote_inputs(reference_image_urls)
        cleaned_reference_video_urls = self._clean_remote_inputs(reference_video_urls)
        cleaned_reference_audio_urls = self._clean_remote_inputs(reference_audio_urls)
        should_send_service_tier = not self.is_seedance_20_family(model)

        payload = {
            "model": model,
            "content": self.build_content(
                task_id,
                prompt,
                first_path or cleaned_first_frame_url,
                last_path or cleaned_last_frame_url,
                [*ref_image_paths, *cleaned_reference_image_urls],
                [*ref_video_paths, *cleaned_reference_video_urls],
                [*ref_audio_paths, *cleaned_reference_audio_urls],
                audio_as_base64,
            ),
            "generate_audio": generate_audio,
            "ratio": ratio,
            "duration": duration,
            "resolution": resolution,
            "seed": seed,
            "watermark": watermark,
            "return_last_frame": return_last_frame,
            "execution_expires_after": execution_expires_after,
        }
        if should_send_service_tier and service_tier.strip():
            payload["service_tier"] = service_tier
        elif should_send_service_tier:
            store.append_log(task_id, "未设置 service_tier，按接口默认值提交")
        else:
            store.append_log(task_id, "当前为 Seedance 2.0 / 2.0 fast，已自动省略 service_tier")
        if callback_url:
            payload["callback_url"] = callback_url
        if safety_identifier:
            payload["safety_identifier"] = safety_identifier
        if camera_fixed:
            payload["camera_fixed"] = True

        store.update(task_id, request_payload=payload)
        store.append_log(task_id, "准备提交生成任务到火山方舟...")

        thread = threading.Thread(target=self._worker, args=(task_id, payload, poll_interval), daemon=True)
        thread.start()
        return task_id

    def start_task_with_payload(
        self,
        *,
        model: str,
        prompt: str,
        payload: dict[str, Any],
        poll_interval: int,
        owner_type: str = "local",
        client_id: str | None = None,
        charge_cents: int = 0,
        charge_points: int = 0,
        task_id_override: str | None = None,
    ) -> str:
        task_id = task_id_override or uuid.uuid4().hex
        now = time.time()
        needs_billing = owner_type == "client" and bool(client_id) and (charge_points > 0 or charge_cents > 0)
        record = TaskRecord(
            task_id=task_id,
            model=model,
            owner_type=owner_type,
            client_id=client_id,
            charge_cents=charge_cents,
            charge_points=charge_points,
            billing_status="pending" if needs_billing else "not_applicable",
            prompt=prompt,
            created_at=now,
            updated_at=now,
            request_payload=payload,
        )
        store.create(record)
        store.append_log(task_id, "已接收兼容模式任务请求")
        thread = threading.Thread(target=self._worker, args=(task_id, payload, poll_interval), daemon=True)
        thread.start()
        return task_id

    def _charge_after_success(self, task_id: str):
        task = store.get(task_id)
        if not task or task.owner_type != "client" or not task.client_id:
            return
        if task.billing_status != "pending":
            return

        amount = task.charge_points if task.charge_points > 0 else task.charge_cents
        if amount <= 0:
            store.update(task_id, billing_status="not_applicable")
            return

        reseller_service.charge_task(
            client_id=task.client_id,
            task_id=task.task_id,
            amount_cents=amount,
            description=f"{task.model} 任务成功后扣费",
        )
        store.update(task_id, billing_status="charged", billed_at=time.time())
        store.append_log(task_id, f"任务成功，已扣除 {amount} 积分")

    def _mark_not_charged(self, task_id: str, reason: str):
        task = store.get(task_id)
        if not task or task.owner_type != "client":
            return
        if task.billing_status == "charged":
            return
        store.update(task_id, billing_status="not_charged")
        store.append_log(task_id, reason)

    def _download_file(self, url: str, save_path: Path):
        session = ark_service.make_session()
        resp = session.get(url, stream=True, timeout=(15, 180))
        resp.raise_for_status()
        with save_path.open("wb") as f:
            for chunk in resp.iter_content(chunk_size=1024 * 1024):
                if chunk:
                    f.write(chunk)

    def _cache_success_outputs(self, task_id: str, video_url: str | None, last_frame_url: str | None):
        if video_url:
            try:
                video_name = f"{task_id}.mp4"
                video_path = settings.outputs_dir / video_name
                self._download_file(video_url, video_path)
                store.update(
                    task_id,
                    local_video_url=f"/outputs/{video_name}",
                    output_file=str(video_path),
                )
                store.append_log(task_id, "视频已缓存到本地 outputs")
            except Exception as exc:
                store.append_log(task_id, f"视频本地缓存失败：{exc}")

        if last_frame_url:
            try:
                last_name = f"{task_id}_last_frame.png"
                last_path = settings.outputs_dir / last_name
                self._download_file(last_frame_url, last_path)
                store.update(
                    task_id,
                    local_last_frame_url=f"/outputs/{last_name}",
                    last_frame_file=str(last_path),
                )
                store.append_log(task_id, "尾帧已缓存到本地 outputs")
            except Exception as exc:
                store.append_log(task_id, f"尾帧本地缓存失败：{exc}")

    def _worker(self, task_id: str, payload: dict[str, Any], poll_interval: int):
        try:
            store.update(task_id, status="running")
            result = ark_service.create_task(payload)
            ark_task_id = result["id"]
            store.update(task_id, ark_task_id=ark_task_id)
            store.append_log(task_id, f"创建成功，Ark 任务 ID：{ark_task_id}")

            max_attempts = 180
            for attempt in range(1, max_attempts + 1):
                query = ark_service.get_task(ark_task_id)
                status = query.get("status", "unknown")
                store.update(task_id, ark_status=status)
                store.append_log(task_id, f"第 {attempt} 次轮询：{status}")

                if status == "succeeded":
                    content = query.get("content", {})
                    video_url = content.get("video_url")
                    last_frame_url = content.get("last_frame_url")

                    store.update(
                        task_id,
                        status="succeeded",
                        result_payload=query,
                        video_url=video_url,
                        last_frame_url=last_frame_url,
                    )
                    store.append_log(task_id, "任务已成功，可先直接预览远端成品")
                    if video_url or last_frame_url:
                        threading.Thread(
                            target=self._cache_success_outputs,
                            args=(task_id, video_url, last_frame_url),
                            daemon=True,
                        ).start()
                    try:
                        self._charge_after_success(task_id)
                    except Exception as charge_error:
                        store.update(task_id, billing_status="charge_failed")
                        store.append_log(task_id, f"任务成功但扣费失败：{charge_error}")
                    return

                if status in {"failed", "expired", "cancelled"}:
                    store.update(task_id, status=status, result_payload=query, error=query.get("error"))
                    self._mark_not_charged(task_id, "任务未成功完成，本次不扣积分")
                    store.append_log(task_id, f"任务结束：{status}")
                    return

                time.sleep(max(1, poll_interval))

            raise TimeoutError("轮询超时")
        except Exception as e:
            store.update(task_id, status="failed", error={"message": str(e)})
            self._mark_not_charged(task_id, "任务异常结束，本次不扣积分")
            store.append_log(task_id, f"发生错误：{e}")


generation_service = GenerationService()
