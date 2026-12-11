"""
Security Tests for AuditAgent Payment Verification & Replay Protection
Tests:
1. Fail-closed offline policy: offline format validation fallback MUST only work when ENV=test.
   In all other environments (production, development, unset), unreachable RPC fails closed.
2. SQLite persistent replay protection: claimed transaction hashes persist across simulated
   process restarts and enforce database-level UNIQUE constraints.
"""

import os
import sqlite3
import pytest
from pathlib import Path

from agent.web3_client import Web3Client
from agent.database import JobDatabase
from agent.payment_verifier import (
    PaymentVerifier,
    PaymentVerificationError,
    ReplayAttackError
)

RECIPIENT = "0x1234567890123456789012345678901234567890"

@pytest.fixture
def offline_web3_client():
    """Web3Client configured with an invalid RPC to simulate network disconnection."""
    return Web3Client(rpc_url="http://127.0.0.1:9999")

# =============================================================================
# Security Fix 1 Tests: Fail-Closed Offline Verification Policy
# =============================================================================

def test_offline_fallback_fails_closed_in_production(offline_web3_client, tmp_path, monkeypatch):
    """When ENV=production and RPC is unreachable, payment verification MUST fail closed."""
    monkeypatch.setenv("ENV", "production")
    db_file = tmp_path / "prod_test.db"
    verifier = PaymentVerifier(web3_client=offline_web3_client, db_path=str(db_file))

    dummy_hash = "0x" + "a" * 64
    with pytest.raises(PaymentVerificationError) as exc_info:
        verifier.verify(
            tx_hash=dummy_hash,
            expected_recipient=RECIPIENT,
            expected_amount_raw=15000000,
            allow_mock=True
        )

    err_msg = str(exc_info.value)
    assert "failed closed" in err_msg.lower()
    assert "ENV=production" in err_msg
    # Ensure transaction was NOT marked as claimed
    assert not verifier.is_processed(dummy_hash)

def test_offline_fallback_fails_closed_when_env_unset_or_development(offline_web3_client, tmp_path, monkeypatch):
    """When ENV is development or unset and RPC is unreachable, fail closed."""
    # Test development
    monkeypatch.setenv("ENV", "development")
    db_file = tmp_path / "dev_test.db"
    verifier = PaymentVerifier(web3_client=offline_web3_client, db_path=str(db_file))

    dummy_hash = "0x" + "b" * 64
    with pytest.raises(PaymentVerificationError) as exc_info:
        verifier.verify(
            tx_hash=dummy_hash,
            expected_recipient=RECIPIENT,
            expected_amount_raw=15000000,
            allow_mock=True
        )
    assert "failed closed" in str(exc_info.value).lower()
    assert "ENV=development" in str(exc_info.value)

    # Test unset ENV (defaults to production)
    monkeypatch.delenv("ENV", raising=False)
    dummy_hash_2 = "0x" + "c" * 64
    with pytest.raises(PaymentVerificationError) as exc_info_unset:
        verifier.verify(
            tx_hash=dummy_hash_2,
            expected_recipient=RECIPIENT,
            expected_amount_raw=15000000,
            allow_mock=True
        )
    assert "failed closed" in str(exc_info_unset.value).lower()
    assert "ENV=production" in str(exc_info_unset.value)

def test_offline_fallback_succeeds_only_in_test_env(offline_web3_client, tmp_path, monkeypatch):
    """When ENV=test and allow_mock=True, format-validation fallback is accepted."""
    monkeypatch.setenv("ENV", "test")
    db_file = tmp_path / "test_env.db"
    verifier = PaymentVerifier(web3_client=offline_web3_client, db_path=str(db_file))

    dummy_hash = "0x" + "d" * 64
    res = verifier.verify(
        tx_hash=dummy_hash,
        expected_recipient=RECIPIENT,
        expected_amount_raw=15000000,
        allow_mock=True
    )
    assert res["verified"] is True
    assert res["mock"] is True
    assert res["tx_hash"] == dummy_hash
    # Confirmed recorded in persistent DB
    assert verifier.is_processed(dummy_hash)

def test_offline_fallback_fails_closed_in_test_env_when_allow_mock_is_false(offline_web3_client, tmp_path, monkeypatch):
    """Even in ENV=test, if allow_mock=False and RPC is unreachable, fail closed."""
    monkeypatch.setenv("ENV", "test")
    db_file = tmp_path / "test_no_mock.db"
    verifier = PaymentVerifier(web3_client=offline_web3_client, db_path=str(db_file))

    dummy_hash = "0x" + "e" * 64
    with pytest.raises(PaymentVerificationError) as exc_info:
        verifier.verify(
            tx_hash=dummy_hash,
            expected_recipient=RECIPIENT,
            expected_amount_raw=15000000,
            allow_mock=False
        )
    assert "failed closed" in str(exc_info.value).lower()

# =============================================================================
# Security Fix 2 Tests: SQLite Replay Protection Across Restarts
# =============================================================================

def test_replay_protection_persists_across_restarts(offline_web3_client, tmp_path, monkeypatch):
    """
    Simulates a service restart:
    1. Instance A claims a transaction hash and saves it in SQLite.
    2. Instance A is destroyed.
    3. Fresh Instance B is initialized pointing to the same SQLite database file.
    4. Instance B rejects the reused hash with ReplayAttackError.
    """
    monkeypatch.setenv("ENV", "test")
    db_file = tmp_path / "restart_replay_test.db"
    tx_hash = "0x" + "f1" * 32

    # --- Step 1: Instance A runs before restart ---
    verifier_process_a = PaymentVerifier(web3_client=offline_web3_client, db_path=str(db_file))
    res = verifier_process_a.verify(
        tx_hash=tx_hash,
        expected_recipient=RECIPIENT,
        expected_amount_raw=10000000,
        allow_mock=True
    )
    assert res["verified"] is True

    # --- Step 2: Simulate process termination & garbage collection ---
    del verifier_process_a

    # --- Step 3: Instance B boots up after restart with the same DB file ---
    verifier_process_b = PaymentVerifier(web3_client=offline_web3_client, db_path=str(db_file))

    # Verification must identify that tx_hash is already claimed in SQLite
    assert verifier_process_b.is_processed(tx_hash) is True

    # Attempting to reuse the same hash must raise ReplayAttackError
    with pytest.raises(ReplayAttackError) as exc_info:
        verifier_process_b.verify(
            tx_hash=tx_hash,
            expected_recipient=RECIPIENT,
            expected_amount_raw=10000000,
            allow_mock=True
        )

    assert "Replay attack detected" in str(exc_info.value)
    assert tx_hash in str(exc_info.value)

def test_sqlite_unique_constraint_blocks_duplicate_inserts(tmp_path):
    """Direct database test: SQLite UNIQUE constraint raises IntegrityError on duplicate hash."""
    db_file = tmp_path / "unique_constraint_test.db"
    db = JobDatabase(db_path=str(db_file))
    tx_hash = "0x" + "12" * 32

    # First insert: succeeds
    db.record_claimed_tx(tx_hash, job_id="job-001", amount_raw="15000000")
    assert db.is_tx_claimed(tx_hash) is True

    # Second insert with identical hash: must fail at SQLite engine level
    with pytest.raises(sqlite3.IntegrityError):
        db.record_claimed_tx(tx_hash, job_id="job-002", amount_raw="15000000")

def test_case_insensitive_replay_defense(offline_web3_client, tmp_path, monkeypatch):
    """Ensure attacker cannot bypass replay protection by changing casing (0xABCD vs 0xabcd)."""
    monkeypatch.setenv("ENV", "test")
    db_file = tmp_path / "case_test.db"
    verifier = PaymentVerifier(web3_client=offline_web3_client, db_path=str(db_file))

    tx_hash_upper = "0x" + ("AB" * 32)
    tx_hash_lower = tx_hash_upper.lower()

    # Claim with uppercase
    verifier.verify(
        tx_hash=tx_hash_upper,
        expected_recipient=RECIPIENT,
        expected_amount_raw=15000000,
        allow_mock=True
    )

    # Attempt replay with lowercase
    with pytest.raises(ReplayAttackError):
        verifier.verify(
            tx_hash=tx_hash_lower,
            expected_recipient=RECIPIENT,
            expected_amount_raw=15000000,
            allow_mock=True
        )
