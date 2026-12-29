
import json
import logging
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import httpx

from analysis.normalizer import FindingsNormalizer
from analysis.report_generator import generate_report
from analysis.schema_validator import validate_report
from analysis.triage import triage_findings

logger = logging.getLogger(__name__)


def _parse_slither_subprocess_result(
    stdout: str,
    stderr: str,
    returncode: int,
) -> dict[str, Any]:
    """Validate and parse JSON output returned by Slither."""
    if returncode != 0:
        raise RuntimeError(
            "Slither execution failed.\n"
            f"Exit code: {returncode}\n"
            f"Error: {(stderr or '')[:1500]}\n"
            f"Output: {(stdout or '')[:500]}"
        )

    try:
        output = json.loads(stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(
            "Slither did not return valid JSON.\n"
            f"Output: {(stdout or '')[:500]}"
        ) from exc

    if not isinstance(output, dict) or output.get("success") is not True:
        raise RuntimeError(
            f"Slither reported an unsuccessful analysis: {output}"
        )

    return output


def _run_slither_docker(
    source_code: str,
    timeout_seconds: int = 180,
) -> dict[str, Any]:
    """Execute Slither inside an isolated Docker container."""
    image = os.getenv(
        "AUDITAGENT_ANALYSIS_IMAGE",
        "auditagent-analysis-sandbox:latest",
    )

    with tempfile.TemporaryDirectory(
        prefix="auditagent-contract-"
    ) as temporary_directory:
        source_dir = Path(temporary_directory)
        source_file = source_dir / "SubmittedContract.sol"
        source_file.write_text(source_code, encoding="utf-8")

        mount_path = str(source_dir.resolve()).replace("\\", "/")

        command = [
            "docker",
            "run",
            "--rm",
            "--network", "none",
            "--read-only",
            "--tmpfs", "/tmp:rw,nosuid,size=256m",
            "--cpus", "2",
            "--memory", "2048m",
            "--mount",
            f"type=bind,source={mount_path},target=/contracts,readonly",
            "--entrypoint", "slither",
            image,
            "/contracts/SubmittedContract.sol",
            "--fail-none",
            "--json", "-",
        ]

        try:
            result = subprocess.run(
                command,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_seconds,
                check=False,
            )
        except FileNotFoundError as exc:
            raise RuntimeError(
                "Docker executable was not found. "
                "Check whether Docker Desktop is installed and running."
            ) from exc
        except subprocess.TimeoutExpired as exc:
            raise TimeoutError(
                f"Slither analysis exceeded {timeout_seconds} seconds."
            ) from exc

        return _parse_slither_subprocess_result(
            result.stdout,
            result.stderr,
            result.returncode,
        )


def _run_slither_local(
    source_code: str,
    timeout_seconds: int = 180,
) -> dict[str, Any]:
    """Execute Slither directly as a local subprocess (for hosted containers without Docker-in-Docker)."""
    with tempfile.TemporaryDirectory(
        prefix="auditagent-contract-"
    ) as temporary_directory:
        source_dir = Path(temporary_directory)
        source_file = source_dir / "SubmittedContract.sol"
        source_file.write_text(source_code, encoding="utf-8")

        command = [
            "slither",
            str(source_file),
            "--fail-none",
            "--json", "-",
        ]

        try:
            result = subprocess.run(
                command,
                cwd=str(source_dir),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_seconds,
                check=False,
            )
        except FileNotFoundError as exc:
            raise RuntimeError(
                "Slither executable was not found for ANALYSIS_BACKEND=local."
            ) from exc
        except subprocess.TimeoutExpired as exc:
            raise TimeoutError(
                f"Slither analysis exceeded {timeout_seconds} seconds."
            ) from exc

        return _parse_slither_subprocess_result(
            result.stdout,
            result.stderr,
            result.returncode,
        )


def run_slither_json(
    source_code: str,
    timeout_seconds: int = 180,
) -> dict[str, Any]:
    """Execute Slither via the configured backend (ANALYSIS_BACKEND=docker|local)."""
    if not source_code or not source_code.strip():
        raise ValueError("Solidity source code cannot be empty.")

    backend = os.getenv("ANALYSIS_BACKEND", "docker").strip().lower() or "docker"
    if backend == "docker":
        return _run_slither_docker(source_code, timeout_seconds=timeout_seconds)
    if backend == "local":
        return _run_slither_local(source_code, timeout_seconds=timeout_seconds)
    raise ValueError(
        f"Unsupported ANALYSIS_BACKEND '{backend}'. Expected 'docker' or 'local'."
    )


def request_reviewer_review(
    job_id: str,
    findings: list[dict[str, Any]],
) -> dict[str, Any] | None:
    """Send normalized and triaged findings to the Reviewer Agent."""

    reviewer_url = os.getenv(
        "AUDITAGENT_REVIEWER_URL",
        "http://127.0.0.1:8001",
    )

    try:
        response = httpx.post(
            f"{reviewer_url.rstrip('/')}/review",
            json={
                "job_id": job_id,
                "findings": findings,
            },
            timeout=5.0,
        )

        response.raise_for_status()
        result = response.json()

        if not isinstance(result, dict):
            logger.warning("Reviewer Agent returned an invalid response.")
            return None

        score = result.get("consensus_score")
        notes = result.get("notes")

        if (
            not isinstance(score, (int, float))
            or isinstance(score, bool)
            or not 0 <= score <= 100
            or not isinstance(notes, str)
        ):
            logger.warning("Reviewer Agent response is missing valid fields.")
            return None

        return result

    except (
        httpx.RequestError,
        httpx.HTTPStatusError,
        ValueError,
    ) as exc:
        logger.warning("Reviewer Agent unavailable: %s", exc)
        return None


def run_analysis(
    source_code: str,
    scan_depth: str = "standard",
    job_id: str = "local-job",
) -> dict[str, Any]:
    """
    Execute Slither, normalize and triage findings,
    generate the report, and request a reviewer opinion.
    """

    # 1. Run static analysis in Docker.
    raw_result = run_slither_json(source_code)

    # 2. Normalize Slither findings.
    findings = FindingsNormalizer.normalize_slither_output(
        raw_result
    )

    # 3. Triage findings. Offline mock mode is used without API keys.
    findings, triage_notes = triage_findings(
        source_code=source_code,
        findings=findings,
    )

    # 4. Generate the report using retained findings.
    report = generate_report(
        job_id=job_id,
        scan_depth=scan_depth,
        source_code=source_code,
        findings=findings,
    )

    report["triage_notes"] = triage_notes

    # 5. Ask the Reviewer Agent for a second opinion.
    review_result = request_reviewer_review(
        job_id=job_id,
        findings=findings,
    )

    if review_result is not None:
        report["second_opinion"] = {
            "consensus_score": review_result["consensus_score"],
            "notes": review_result["notes"],
        }

    # 6. Validate the final report.
    validate_report(report)

    return report


if __name__ == "__main__":
    report = run_analysis(
        "pragma solidity ^0.8.20; contract Test {}",
        scan_depth="standard",
        job_id="local-job",
    )

    print(json.dumps(report, indent=2))
