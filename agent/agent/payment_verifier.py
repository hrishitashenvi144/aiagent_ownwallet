"""
AuditAgent Payment Verifier Module
Enforces x402 on-chain payment verification and defends against replay attacks:
- Persists claimed transaction hashes in SQLite with UNIQUE constraints so replay defense survives restarts.
- Enforces fail-closed security: offline mock verification is strictly restricted to ENV=test.
"""

import os
import sqlite3
from typing import Dict, Any, Optional
from agent.web3_client import Web3Client
from agent.database import JobDatabase

class PaymentVerificationError(Exception):
    """Base error for payment verification failures."""
    pass

class ReplayAttackError(PaymentVerificationError):
    """Raised when an on-chain transaction hash is re-submitted for another job."""
    pass

class InvalidPaymentProofError(PaymentVerificationError):
    """Raised when the format or content of the payment proof header is invalid."""
    pass

class PaymentUnderpaidError(PaymentVerificationError):
    """Raised when the transaction value is less than the required quote."""
    pass

class PaymentVerifier:
    """
    Validates on-chain transactions and guards against replay attacks using persistent SQLite storage.
    """

    def __init__(
        self,
        web3_client: Optional[Web3Client] = None,
        db: Optional[JobDatabase] = None,
        db_path: Optional[str] = None
    ):
        self.web3_client = web3_client or Web3Client()
        self.db = db or JobDatabase(db_path=db_path)

    def is_processed(self, tx_hash: str) -> bool:
        """Check if a transaction hash has already been registered in the SQLite database."""
        return self.db.is_tx_claimed(tx_hash)

    def mark_processed(
        self,
        tx_hash: str,
        job_id: Optional[str] = None,
        amount_raw: Optional[int] = None
    ) -> None:
        """
        Register a transaction hash as claimed in SQLite.
        Guaranteed to raise ReplayAttackError if the hash already exists.
        """
        clean_hash = tx_hash.strip().lower()
        try:
            self.db.record_claimed_tx(
                tx_hash=clean_hash,
                job_id=job_id,
                amount_raw=str(amount_raw) if amount_raw is not None else None
            )
        except sqlite3.IntegrityError as exc:
            raise ReplayAttackError(
                f"Replay attack detected: transaction {clean_hash} has already been claimed."
            ) from exc

    def reset_processed(self) -> None:
        """Clear processed hashes (for test suite isolation)."""
        self.db.clear_all()

    def verify(
        self,
        tx_hash: str,
        expected_recipient: str,
        expected_amount_raw: int,
        expected_job_id: Optional[str] = None,
        allow_mock: bool = False
    ) -> Dict[str, Any]:
        """
        Verify payment proof:
        1. Reject if tx_hash has already been claimed in SQLite (Replay Defense).
        2. Validate hex structure (0x + 64 hex characters).
        3. If Web3 RPC is online, verify on-chain receipt and transfer logs.
        4. If Web3 RPC is offline, permit mock hash ONLY when ENV=test (Fail-Closed Policy).
        """
        if not tx_hash:
            raise InvalidPaymentProofError("Payment proof is missing or empty.")

        clean_hash = tx_hash.strip().lower()
        if not clean_hash.startswith("0x"):
            clean_hash = "0x" + clean_hash

        # Strict hex pattern check
        if len(clean_hash) != 66:
            raise InvalidPaymentProofError(
                f"Invalid transaction hash length: {len(clean_hash)}. Must be 66 characters."
            )
        try:
            int(clean_hash[2:], 16)
        except ValueError:
            raise InvalidPaymentProofError("Transaction hash contains non-hexadecimal characters.")

        # Replay Attack Protection: check persistent SQLite database
        if self.is_processed(clean_hash):
            raise ReplayAttackError(
                f"Replay attack detected: transaction {clean_hash} has already been claimed."
            )

        # On-Chain Verification
        if self.web3_client and self.web3_client.is_connected:
            try:
                verification_result = self.web3_client.verify_usdc_payment(
                    tx_hash=clean_hash,
                    expected_recipient=expected_recipient,
                    expected_amount_raw=expected_amount_raw,
                    expected_job_id=expected_job_id
                )
                self.mark_processed(
                    clean_hash,
                    job_id=expected_job_id,
                    amount_raw=expected_amount_raw
                )
                return verification_result
            except Exception as exc:
                if isinstance(exc, ReplayAttackError):
                    raise
                raise PaymentVerificationError(f"On-chain verification failed: {str(exc)}") from exc

        # Fail-Closed Offline Security Policy:
        # Offline format-validation fallback ONLY permitted when ENV=test
        current_env = os.getenv("ENV", "production").lower()
        if current_env == "test" and allow_mock:
            self.mark_processed(
                clean_hash,
                job_id=expected_job_id,
                amount_raw=expected_amount_raw
            )
            return {
                "verified": True,
                "mock": True,
                "tx_hash": clean_hash,
                "recipient": expected_recipient,
                "amount_raw": expected_amount_raw
            }

        raise PaymentVerificationError(
            f"Web3 RPC endpoint unreachable; payment verification failed closed (ENV={current_env}). "
            "Offline mock verification is strictly restricted to ENV=test."
        )
