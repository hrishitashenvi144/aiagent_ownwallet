"""
Sandboxed Subprocess & Input Validation Helpers for AuditAgent.
Shared by analysis/runner.py (Slither) and agent/tools.py (Foundry PoC execution).
"""

from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping, Optional, Sequence

MAX_SOURCE_BYTES = 200 * 1024  # 200 KB max contract size
MAX_SUBPROCESS_OUTPUT_BYTES = 1024 * 1024  # 1 MB stdout/stderr cap
DEFAULT_MEMORY_LIMIT_MB = 2048
DEFAULT_CPU_LIMIT_SECONDS = 180

HARDENED_FOUNDRY_TOML = """[profile.default]
src = "src"
test = "test"
out = "out"
libs = []
remappings = []
script = "disabled_scripts"
solc_version = "0.8.20"
auto_detect_solc = false
optimizer = false
ffi = false
offline = true
"""

_IMPORT_PATTERN = re.compile(
    r"""^\s*import\s+(?:[^;"']*\bfrom\s+)?["']([^"']+)["']\s*;""",
    re.MULTILINE,
)

_ALLOWED_SCRUBBED_KEYS = {
    "PATH",
    "HOME",
    "TMPDIR",
    "TEMP",
    "TMP",
    "LANG",
    "PYTHONNOUSERSITE",
    "PYTHONDONTWRITEBYTECODE",
    "SOLC_VERSION",
    "FOUNDRY_DISABLE_NIGHTLY_WARNING",
    "FOUNDRY_OFFLINE",
    "SYSTEMROOT",
}


@dataclass
class SubprocessResult:
    returncode: int
    stdout: str
    stderr: str


def validate_solidity_input(
    source_code: str,
    max_bytes: int = MAX_SOURCE_BYTES,
) -> str:
    """
    Validate submitted Solidity source code as untrusted text input:
    - Must be non-empty UTF-8 text (no NUL or binary control chars)
    - Must not exceed max_bytes (200 KB default)
    - Rejects import paths that traverse directories or escape the temp workspace
    """
    if not isinstance(source_code, str) or not source_code.strip():
        raise ValueError("Solidity source code cannot be empty.")

    if "\x00" in source_code:
        raise ValueError("Solidity source must be text only (NUL byte rejected).")

    for ch in source_code:
        code = ord(ch)
        if code < 32 and ch not in ("\n", "\r", "\t"):
            raise ValueError("Solidity source must be printable text only (control bytes rejected).")

    encoded = source_code.encode("utf-8")
    if len(encoded) > max_bytes:
        raise ValueError(
            f"Solidity source exceeds maximum allowed size ({len(encoded)} > {max_bytes} bytes)."
        )

    for match in _IMPORT_PATTERN.finditer(source_code):
        import_path = match.group(1).strip()
        lower = import_path.lower()
        if (
            not import_path
            or ".." in import_path.replace("\\", "/").split("/")
            or import_path.startswith(("/", "\\"))
            or "\\" in import_path
            or re.match(r"^[A-Za-z]:", import_path)
            or lower.startswith(("http://", "https://", "file://", "ftp://", "ipfs://"))
        ):
            raise ValueError(
                f"Rejected unsafe import path '{import_path}': external or escaping paths are forbidden."
            )

    return source_code


def find_cached_solc(version: str = "0.8.20") -> Optional[str]:
    """Locate a pre-installed solc binary without writing to user home."""
    exe_name = "solc.exe" if os.name == "nt" else "solc"
    candidates = [
        Path.home() / "AppData" / "Roaming" / "svm" / version / exe_name,
        Path.home() / ".svm" / version / exe_name,
        Path.home() / ".solc-select" / "artifacts" / f"solc-{version}" / f"solc-{version}",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    which_solc = shutil.which("solc")
    return which_solc


def build_scrubbed_env(
    temp_home: str | Path,
    mode: str = "slither",
    base_env: Optional[Mapping[str, str]] = None,
) -> dict[str, str]:
    """
    Construct a strictly minimal subprocess environment.
    Never passes AGENT_SESSION_KEY, OWNER_PRIVATE_KEY, GROQ_API_KEY, or any *_KEY/*_SECRET variable.
    """
    src_env = base_env if base_env is not None else os.environ
    path_parts = [p for p in src_env.get("PATH", "").split(os.pathsep) if p]

    if mode == "forge":
        foundry_bin = Path.home() / ".foundry" / "bin"
        if foundry_bin.is_dir() and str(foundry_bin) not in path_parts:
            path_parts.append(str(foundry_bin))
        cached_solc = find_cached_solc("0.8.20")
        if cached_solc:
            solc_dir = str(Path(cached_solc).parent)
            if solc_dir not in path_parts:
                path_parts.append(solc_dir)

    temp_home_str = str(temp_home)
    env: dict[str, str] = {
        "PATH": os.pathsep.join(path_parts),
        "HOME": temp_home_str,
        "TMPDIR": temp_home_str,
        "TEMP": temp_home_str,
        "TMP": temp_home_str,
        "LANG": "C.UTF-8",
        "PYTHONNOUSERSITE": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "SOLC_VERSION": "0.8.20",
        "FOUNDRY_DISABLE_NIGHTLY_WARNING": "1",
        "FOUNDRY_OFFLINE": "true",
    }

    if os.name == "nt" and src_env.get("SYSTEMROOT"):
        env["SYSTEMROOT"] = src_env["SYSTEMROOT"]

    # Defense-in-depth assert: only explicitly allowlisted keys leave this builder
    return {k: v for k, v in env.items() if k in _ALLOWED_SCRUBBED_KEYS}


def _posix_resource_preexec(memory_limit_mb: int, cpu_limit_seconds: int):
    """Apply process group isolation and OS resource caps on POSIX."""
    def _setup():
        os.setsid()
        try:
            import resource

            mem_bytes = int(memory_limit_mb) * 1024 * 1024
            if mem_bytes > 0:
                resource.setrlimit(resource.RLIMIT_AS, (mem_bytes, mem_bytes))
            if cpu_limit_seconds > 0:
                resource.setrlimit(resource.RLIMIT_CPU, (cpu_limit_seconds, cpu_limit_seconds))
        except Exception:
            # Some containers enforce tighter cgroups or disallow lowering hard limits
            pass

    return _setup


def _kill_process_tree(proc: subprocess.Popen[str]) -> None:
    """Terminate the entire spawned process group cleanly."""
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                timeout=5,
                check=False,
            )
        except Exception:
            pass
        try:
            proc.kill()
        except Exception:
            pass
    else:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def run_isolated_subprocess(
    command: Sequence[str],
    cwd: str | Path,
    env: Mapping[str, str],
    timeout_seconds: int = 180,
    max_output_bytes: int = MAX_SUBPROCESS_OUTPUT_BYTES,
    memory_limit_mb: int = DEFAULT_MEMORY_LIMIT_MB,
    cpu_limit_seconds: Optional[int] = None,
) -> SubprocessResult:
    """
    Execute a subprocess in its own process group with scrubbed env, timeout group-kill,
    OS memory/CPU rlimits where supported, and capped stdout/stderr buffers.
    """
    popen_kwargs: dict[str, object] = {
        "cwd": str(cwd),
        "env": dict(env),
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "stdin": subprocess.DEVNULL,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
    }

    cpu_cap = cpu_limit_seconds if cpu_limit_seconds is not None else timeout_seconds
    if os.name == "nt":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
    else:
        popen_kwargs["preexec_fn"] = _posix_resource_preexec(memory_limit_mb, cpu_cap)

    proc = subprocess.Popen(list(command), **popen_kwargs)  # type: ignore[arg-type]
    try:
        stdout, stderr = proc.communicate(timeout=timeout_seconds)
    except subprocess.TimeoutExpired as exc:
        _kill_process_tree(proc)
        try:
            proc.communicate(timeout=5)
        except Exception:
            pass
        raise TimeoutError(
            f"Subprocess exceeded {timeout_seconds} seconds and process group was killed."
        ) from exc

    return SubprocessResult(
        returncode=proc.returncode,
        stdout=(stdout or "")[:max_output_bytes],
        stderr=(stderr or "")[:max_output_bytes],
    )
