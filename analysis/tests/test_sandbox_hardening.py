"""
Phase 3 Tests: Scanner Isolation, Scrubbed Environment, Input Validation & Docker Hardening.
"""

import json
import os
import shutil
import sys
from pathlib import Path

import pytest

from analysis.runner import run_slither_json
from analysis.sandbox import (
    HARDENED_FOUNDRY_TOML,
    MAX_SOURCE_BYTES,
    build_scrubbed_env,
    find_cached_solc,
    run_isolated_subprocess,
    validate_solidity_input,
)


def _find_forge() -> str | None:
    found = shutil.which("forge")
    if found:
        return found
    home_forge = Path.home() / ".foundry" / "bin" / ("forge.exe" if os.name == "nt" else "forge")
    return str(home_forge) if home_forge.is_file() else None


def test_build_scrubbed_env_strips_all_secrets(tmp_path, monkeypatch):
    monkeypatch.setenv("AGENT_SESSION_KEY", "0x" + "1" * 64)
    monkeypatch.setenv("SESSION_KEY", "0x" + "2" * 64)
    monkeypatch.setenv("OWNER_PRIVATE_KEY", "0x" + "3" * 64)
    monkeypatch.setenv("GROQ_API_KEY", "gsk_secret_12345")
    monkeypatch.setenv("CUSTOM_API_KEY", "should-not-leak")
    monkeypatch.setenv("APP_SECRET", "should-not-leak-either")

    env = build_scrubbed_env(tmp_path / "sandbox_home", mode="slither")

    assert env["HOME"] == str(tmp_path / "sandbox_home")
    assert "PATH" in env
    for forbidden in (
        "AGENT_SESSION_KEY",
        "SESSION_KEY",
        "OWNER_PRIVATE_KEY",
        "GROQ_API_KEY",
        "CUSTOM_API_KEY",
        "APP_SECRET",
    ):
        assert forbidden not in env
    assert not any(k.endswith("_KEY") or k.endswith("_SECRET") for k in env)


def test_forge_cannot_read_agent_session_key_via_vm_envstring(tmp_path, monkeypatch):
    forge_bin = _find_forge()
    if not forge_bin:
        pytest.skip("Foundry forge binary not installed locally.")

    monkeypatch.setenv("AGENT_SESSION_KEY", "0x" + "a" * 64)
    monkeypatch.setenv("GROQ_API_KEY", "gsk_never_visible_to_forge")
    monkeypatch.setenv("OWNER_PRIVATE_KEY", "0x" + "b" * 64)

    proj = tmp_path / "proj"
    home = tmp_path / "home"
    (proj / "src").mkdir(parents=True)
    (proj / "test").mkdir(parents=True)
    home.mkdir(parents=True)

    (proj / "foundry.toml").write_text(HARDENED_FOUNDRY_TOML, encoding="utf-8")
    (proj / "test" / "EnvLeakCheck.t.sol").write_text(
        """// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface Vm {
    function envString(string calldata name) external view returns (string memory);
    function envOr(string calldata name, string calldata defaultValue) external view returns (string memory);
    function expectRevert() external;
}

contract EnvLeakCheckTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function test_CannotReadAgentSessionKeyOrGroqKey() public view {
        string memory s = vm.envOr("AGENT_SESSION_KEY", "REDACTED_ABSENT");
        require(
            keccak256(bytes(s)) == keccak256(bytes("REDACTED_ABSENT")),
            "AGENT_SESSION_KEY leaked into forge env"
        );
        string memory g = vm.envOr("GROQ_API_KEY", "REDACTED_ABSENT");
        require(
            keccak256(bytes(g)) == keccak256(bytes("REDACTED_ABSENT")),
            "GROQ_API_KEY leaked into forge env"
        );
    }

    function readSecret() external view returns (string memory) {
        return vm.envString("AGENT_SESSION_KEY");
    }

    function test_VmEnvStringRevertsBecauseEnvScrubbed() public {
        vm.expectRevert();
        this.readSecret();
    }
}
""",
        encoding="utf-8",
    )

    cmd = [forge_bin, "test", "--offline"]
    cached_solc = find_cached_solc("0.8.20")
    if cached_solc:
        cmd.extend(["--use", cached_solc])

    env = build_scrubbed_env(home, mode="forge")
    res = run_isolated_subprocess(cmd, cwd=proj, env=env, timeout_seconds=45)
    assert res.returncode == 0, f"Unexpected forge failure:\n{res.stdout}\n{res.stderr}"


def test_hardened_foundry_profile_disables_ffi_and_fs():
    assert "ffi = false" in HARDENED_FOUNDRY_TOML
    assert "offline = true" in HARDENED_FOUNDRY_TOML
    assert "libs = []" in HARDENED_FOUNDRY_TOML
    assert "fs_permissions" not in HARDENED_FOUNDRY_TOML


def test_input_validation_rejects_oversize_binary_and_escaping_imports():
    # Reject > 200 KB
    oversized = "pragma solidity ^0.8.20; contract Big { /* " + ("a" * (MAX_SOURCE_BYTES + 10)) + " */ }"
    with pytest.raises(ValueError, match="maximum allowed size"):
        validate_solidity_input(oversized)

    # Reject binary/NUL bytes
    with pytest.raises(ValueError, match="text only"):
        validate_solidity_input("pragma solidity ^0.8.20;\x00contract Evil {}")

    # Reject escaping imports
    for bad_import in (
        'import "../secrets.sol"; contract A {}',
        'import "/etc/passwd"; contract B {}',
        'import "https://evil.example/payload.sol"; contract C {}',
        'import {X} from "..\\secret.sol"; contract D {}',
    ):
        with pytest.raises(ValueError, match="unsafe import"):
            validate_solidity_input(bad_import)


def test_isolated_subprocess_kills_on_timeout_and_caps_output(tmp_path):
    env = build_scrubbed_env(tmp_path, mode="slither")

    with pytest.raises(TimeoutError):
        run_isolated_subprocess(
            [sys.executable, "-c", "import time; time.sleep(10)"],
            cwd=tmp_path,
            env=env,
            timeout_seconds=1,
        )

    res = run_isolated_subprocess(
        [sys.executable, "-c", "print('X' * 5000)"],
        cwd=tmp_path,
        env=env,
        timeout_seconds=10,
        max_output_bytes=200,
    )
    assert res.returncode == 0
    assert len(res.stdout) == 200


def test_docker_hardening_flags_and_dockerfile(monkeypatch):
    monkeypatch.setenv("ANALYSIS_BACKEND", "docker")
    captured_cmds = []
    captured_envs = []

    class FakeRes:
        returncode = 0
        stdout = json.dumps({"success": True, "error": None, "results": {"detectors": []}})
        stderr = ""

    def fake_isolated(cmd, cwd, env, timeout_seconds=180, **kwargs):
        captured_cmds.append(cmd)
        captured_envs.append(env)
        return FakeRes()

    import analysis.runner as runner_mod

    monkeypatch.setattr(runner_mod, "run_isolated_subprocess", fake_isolated)
    run_slither_json("pragma solidity ^0.8.20; contract Clean {}")

    cmd = captured_cmds[0]
    joined = " ".join(cmd)
    assert "--network none" in joined
    assert "--read-only" in cmd
    assert "--cap-drop ALL" in joined
    assert "--security-opt no-new-privileges" in joined
    assert "--pids-limit" in cmd
    assert "--cpus" in cmd
    assert "--memory" in cmd
    assert "--tmpfs" in cmd and "noexec" in joined
    assert "--user" in cmd
    assert "readonly" in joined
    assert "docker.sock" not in joined
    assert "GROQ_API_KEY" not in captured_envs[0]
    assert "AGENT_SESSION_KEY" not in captured_envs[0]

    dockerfile = (Path(__file__).resolve().parents[1] / "Dockerfile").read_text(encoding="utf-8")
    assert "slither-analyzer==" in dockerfile
    assert "solc-select==" in dockerfile
    assert "USER 1001:1001" in dockerfile
