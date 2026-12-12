
import json
import os
from typing import Any, Protocol

import httpx
from dotenv import load_dotenv


class LLMClientError(RuntimeError):
    """Raised when an LLM provider cannot return valid JSON."""


class LLMClient(Protocol):
    provider: str

    def generate_json(
        self,
        system_prompt: str,
        user_payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Generate a structured JSON response."""
        ...


def parse_json_response(content: str) -> dict[str, Any]:
    """Parse a JSON object returned by a model."""

    text = content.strip()

    if text.startswith("```"):
        lines = text.splitlines()
        if lines[-1].strip() == "```":
            text = "\n".join(lines[1:-1])

    try:
        result = json.loads(text)
    except json.JSONDecodeError as exc:
        raise LLMClientError(
            "The LLM provider returned invalid JSON."
        ) from exc

    if not isinstance(result, dict):
        raise LLMClientError(
            "The LLM response must be a JSON object."
        )

    return result


class MockLLMClient:
    """
    Offline deterministic provider.

    This is not an actual language model. It applies a small,
    transparent rule to identify redundant informational findings.
    """

    provider = "mock"

    def generate_json(
        self,
        system_prompt: str,
        user_payload: dict[str, Any],
    ) -> dict[str, Any]:

        findings = user_payload.get("findings", [])
        decisions = []

        for finding in findings:
            location = finding.get("location") or {}
            severity = finding.get("severity", "Informational")

            file_name = location.get("file")
            function_name = location.get("function_name")

            title = str(finding.get("title", "")).lower()
            finding_id = str(finding.get("id", "")).lower()

            redundant_low_level_notice = (
                severity == "Informational"
                and (
                    "low level calls" in title
                    or "low-level-calls" in finding_id
                )
            )

            overlapping_actionable_finding = any(
                other.get("severity") in {"Critical", "High", "Medium"}
                and (other.get("location") or {}).get("file") == file_name
                and (other.get("location") or {}).get(
                    "function_name"
                ) == function_name
                and other.get("id") != finding.get("id")
                for other in findings
            )

            if (
                redundant_low_level_notice
                and overlapping_actionable_finding
            ):
                decisions.append(
                    {
                        "finding_id": finding.get("id"),
                        "action": "suppress",
                        "confidence": "High",
                        "reason": (
                            "This informational low-level-call notice "
                            "overlaps with a more actionable finding "
                            "in the same function."
                        ),
                    }
                )
            else:
                decisions.append(
                    {
                        "finding_id": finding.get("id"),
                        "action": "keep",
                        "confidence": "High",
                        "reason": (
                            "Retained for review. No supported "
                            "suppression rule applies."
                        ),
                    }
                )

        return {
            "decisions": decisions,
            "summary": (
                "Offline deterministic triage completed. "
                "No live language-model inference was performed."
            ),
        }


class AnthropicLLMClient:
    provider = "anthropic"

    def __init__(self, api_key: str, model: str):
        self.api_key = api_key
        self.model = model

    def generate_json(
        self,
        system_prompt: str,
        user_payload: dict[str, Any],
    ) -> dict[str, Any]:

        try:
            response = httpx.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": self.api_key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json={
                    "model": self.model,
                    "max_tokens": 3000,
                    "system": system_prompt,
                    "messages": [
                        {
                            "role": "user",
                            "content": json.dumps(user_payload),
                        }
                    ],
                },
                timeout=45.0,
            )
            response.raise_for_status()
            data = response.json()

            content = data.get("content", [])
            text_blocks = [
                block.get("text", "")
                for block in content
                if block.get("type") == "text"
            ]

            if not text_blocks:
                raise LLMClientError(
                    "Anthropic returned no text content."
                )

            return parse_json_response("\n".join(text_blocks))

        except httpx.HTTPError as exc:
            raise LLMClientError(
                f"Anthropic request failed: {exc}"
            ) from exc


class OpenAILLMClient:
    provider = "openai"

    def __init__(self, api_key: str, model: str):
        self.api_key = api_key
        self.model = model

    def generate_json(
        self,
        system_prompt: str,
        user_payload: dict[str, Any],
    ) -> dict[str, Any]:

        try:
            response = httpx.post(
                "https://api.openai.com/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {self.api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": self.model,
                    "temperature": 0,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {
                            "role": "system",
                            "content": system_prompt,
                        },
                        {
                            "role": "user",
                            "content": json.dumps(user_payload),
                        },
                    ],
                },
                timeout=45.0,
            )
            response.raise_for_status()
            data = response.json()

            content = data["choices"][0]["message"]["content"]

            return parse_json_response(content)

        except (httpx.HTTPError, KeyError, IndexError, TypeError) as exc:
            raise LLMClientError(
                f"OpenAI request failed: {exc}"
            ) from exc


def create_llm_client() -> LLMClient:
    """
    Select a provider using environment configuration.

    Defaults to the offline mock provider when no provider
    is explicitly configured.
    """

    load_dotenv()

    provider = os.getenv(
        "AUDITAGENT_LLM_PROVIDER",
        "mock",
    ).strip().lower()

    if provider == "mock":
        return MockLLMClient()

    if provider == "anthropic":
        api_key = os.getenv("ANTHROPIC_API_KEY")
        model = os.getenv("ANTHROPIC_MODEL")

        if not api_key or not model:
            raise LLMClientError(
                "Anthropic requires ANTHROPIC_API_KEY "
                "and ANTHROPIC_MODEL."
            )

        return AnthropicLLMClient(api_key, model)

    if provider == "openai":
        api_key = os.getenv("OPENAI_API_KEY")
        model = os.getenv("OPENAI_MODEL")

        if not api_key or not model:
            raise LLMClientError(
                "OpenAI requires OPENAI_API_KEY and OPENAI_MODEL."
            )

        return OpenAILLMClient(api_key, model)

    raise LLMClientError(
        f"Unsupported LLM provider: {provider}"
    )
