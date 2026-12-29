"""
API and runtime output sanitization, rate limiting, concurrency throttling,
and request body size enforcement for the AuditAgent FastAPI service.
"""

import os
import re
import threading
import time
from collections import defaultdict, deque
from contextlib import contextmanager
from typing import Any, Deque, Dict, Iterator, Optional, Tuple


_SECRET_ENV_NAMES = {
    "AGENT_SESSION_KEY",
    "OWNER_PRIVATE_KEY",
    "PRIVATE_KEY",
    "SESSION_KEY",
    "GROQ_API_KEY",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "BASESCAN_API_KEY",
}
_SECRET_ENV_SUFFIXES = ("_KEY", "_SECRET", "_PASSWORD", "_TOKEN")


def _active_secret_values() -> list[str]:
    """Collect active secret values from environment so they can be redacted from outputs."""
    values: list[str] = []
    for k, v in os.environ.items():
        if not v or len(v) < 6:
            continue
        upper = k.upper()
        if upper.endswith("_ADDRESS") or upper.endswith("_URL") or upper.endswith("_PATH"):
            continue
        if upper in _SECRET_ENV_NAMES or upper.endswith(_SECRET_ENV_SUFFIXES):
            values.append(v)
    # Redact longest values first to prevent partial remnants
    values.sort(key=len, reverse=True)
    return values


def sanitize_sensitive_text(text: str, redact_paths: bool = False) -> str:
    """
    Strip secret values, API keys, hex private keys, and optionally local filesystem paths
    from error messages, LLM prompts, and execution traces.
    """
    if not text:
        return ""

    cleaned = str(text)
    for secret in _active_secret_values():
        if secret in cleaned:
            cleaned = cleaned.replace(secret, "[REDACTED]")

    cleaned = re.sub(r"Bearer\s+[A-Za-z0-9._\-]+", "Bearer [REDACTED]", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\b(gsk_|sk-ant-|sk-proj-|sk-)[A-Za-z0-9_\-]+\b", "[REDACTED_KEY]", cleaned)
    cleaned = re.sub(r"\b0x[a-fA-F0-9]{64}\b", "0x[REDACTED_HEX]", cleaned)

    if redact_paths:
        # Redact Windows drive paths (C:\...) and Unix root host paths (/Users/..., /home/..., /tmp/..., /app/...)
        cleaned = re.sub(r"[A-Za-z]:\\(?:[^\\\s\"']+\\)*[^\\\s\"']*", "[REDACTED_PATH]", cleaned)
        cleaned = re.sub(
            r"(?<![A-Za-z0-9_])/(?:Users|home|tmp|var|app|etc|opt|root)/[^\s\"',;:\)]*",
            "[REDACTED_PATH]",
            cleaned,
        )
        # Drop Python traceback headers/frames if accidentally stringified
        cleaned = re.sub(
            r"Traceback \(most recent call last\):[\s\S]*",
            "[REDACTED_TRACEBACK]",
            cleaned,
        )

    return cleaned


def sanitize_structure(value: Any, redact_paths: bool = False) -> Any:
    """Recursively sanitize dicts, lists, and strings before storing in traces or responses."""
    if isinstance(value, str):
        return sanitize_sensitive_text(value, redact_paths=redact_paths)
    if isinstance(value, list):
        return [sanitize_structure(item, redact_paths=redact_paths) for item in value]
    if isinstance(value, tuple):
        return [sanitize_structure(item, redact_paths=redact_paths) for item in value]
    if isinstance(value, dict):
        return {
            str(k): sanitize_structure(v, redact_paths=redact_paths)
            for k, v in value.items()
        }
    return value


class SlidingWindowRateLimiter:
    """Thread-safe per-IP sliding-window rate limiter."""

    def __init__(self, max_requests: int = 30, window_seconds: int = 60):
        self.max_requests = max(1, int(max_requests))
        self.window_seconds = max(1, int(window_seconds))
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def configure(self, max_requests: int, window_seconds: int) -> None:
        with self._lock:
            self.max_requests = max(1, int(max_requests))
            self.window_seconds = max(1, int(window_seconds))
            self._buckets.clear()

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def check(self, client_ip: str) -> Tuple[bool, int]:
        """Record a hit for client_ip; returns (allowed, retry_after_seconds)."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        key = client_ip or "unknown"

        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])) + 1)
                return False, retry_after

            bucket.append(now)
            return True, 0


class ScanQueueTimeoutError(RuntimeError):
    """Raised when waiting for an available analysis worker slot exceeds queue timeout."""


class ScanConcurrencyLimiter:
    """Limits concurrent heavy analysis jobs (1..2) while queueing extra requests."""

    def __init__(self, max_concurrent: int = 2, queue_timeout_seconds: float = 120.0):
        self.max_concurrent = max(1, min(2, int(max_concurrent)))
        self.queue_timeout_seconds = max(0.05, float(queue_timeout_seconds))
        self._semaphore = threading.BoundedSemaphore(self.max_concurrent)
        self._lock = threading.Lock()
        self.active_count = 0
        self.peak_active_count = 0

    def configure(self, max_concurrent: int, queue_timeout_seconds: float) -> None:
        with self._lock:
            self.max_concurrent = max(1, min(2, int(max_concurrent)))
            self.queue_timeout_seconds = max(0.05, float(queue_timeout_seconds))
            self._semaphore = threading.BoundedSemaphore(self.max_concurrent)
            self.active_count = 0
            self.peak_active_count = 0

    @contextmanager
    def acquire(self) -> Iterator[None]:
        acquired = self._semaphore.acquire(timeout=self.queue_timeout_seconds)
        if not acquired:
            raise ScanQueueTimeoutError("Analysis worker queue is busy. Please retry shortly.")
        with self._lock:
            self.active_count += 1
            if self.active_count > self.peak_active_count:
                self.peak_active_count = self.active_count
        try:
            yield
        finally:
            with self._lock:
                self.active_count = max(0, self.active_count - 1)
            self._semaphore.release()


class RequestBodyTooLargeError(Exception):
    """Internal sentinel raised when streamed request payload exceeds max_body_bytes."""


class RequestSizeLimitMiddleware:
    """Pure ASGI middleware capping incoming HTTP request payload size."""

    def __init__(self, app, max_body_bytes: int = 256 * 1024):
        self.app = app
        self.max_body_bytes = max(1024, int(max_body_bytes))

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        raw_len = headers.get(b"content-length")
        if raw_len is not None:
            try:
                if int(raw_len.decode("ascii")) > self.max_body_bytes:
                    await self._send_413(send)
                    return
            except ValueError:
                pass

        received_bytes = 0
        response_started = False

        async def guarded_receive():
            nonlocal received_bytes
            message = await receive()
            if message["type"] == "http.request":
                received_bytes += len(message.get("body", b""))
                if received_bytes > self.max_body_bytes:
                    raise RequestBodyTooLargeError()
            return message

        async def tracked_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, guarded_receive, tracked_send)
        except RequestBodyTooLargeError:
            if not response_started:
                await self._send_413(send)

    @staticmethod
    async def _send_413(send) -> None:
        import json as _json

        payload = _json.dumps({"detail": "Request body exceeds maximum allowed size."}).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(payload)).encode("ascii")),
                ],
            }
        )
        await send({"type": "http.response.body", "body": payload})
