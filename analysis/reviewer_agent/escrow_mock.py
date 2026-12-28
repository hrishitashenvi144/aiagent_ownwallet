from __future__ import annotations

import re
from dataclasses import dataclass
from enum import Enum
from typing import Any


class EscrowStatus(str, Enum):
    OPEN = "open"
    REVIEW_SUBMITTED = "review_submitted"
    CLAIMED = "claimed"
    REFUNDED = "refunded"


@dataclass
class EscrowRecord:
    escrow_id: str
    primary_agent: str
    reviewer_id: str
    amount_units: int
    expires_at: int
    status: EscrowStatus = EscrowStatus.OPEN
    report_hash: str | None = None
    signature_supplied: bool = False
    signature_cryptographically_verified: bool = False


class MockEscrow:
    """In-memory escrow state machine for local integration tests.

    Amounts are integer USDC base units (6 decimal places).
    This mock does not connect to a blockchain, transfer tokens,
    verify cryptographic signatures, or create transaction hashes.
    """

    is_mock = True

    def __init__(self) -> None:
        self._records: dict[str, EscrowRecord] = {}

    def open_escrow(
        self,
        *,
        escrow_id: str,
        primary_agent: str,
        reviewer_id: str,
        amount_units: int,
        expires_at: int,
        now: int,
    ) -> dict[str, Any]:
        if not escrow_id.strip():
            raise ValueError("escrow_id must not be empty")
        if escrow_id in self._records:
            raise ValueError("escrow_id already exists")
        if not primary_agent.strip() or not reviewer_id.strip():
            raise ValueError("Agent and reviewer identifiers are required")
        if not isinstance(amount_units, int) or isinstance(amount_units, bool):
            raise TypeError("amount_units must be an integer")
        if amount_units <= 0:
            raise ValueError("amount_units must be positive")
        if expires_at <= now:
            raise ValueError("expires_at must be later than now")

        record = EscrowRecord(
            escrow_id=escrow_id,
            primary_agent=primary_agent,
            reviewer_id=reviewer_id,
            amount_units=amount_units,
            expires_at=expires_at,
        )
        self._records[escrow_id] = record
        return self.get_escrow(escrow_id)

    def submit_review(
        self,
        *,
        escrow_id: str,
        caller: str,
        report_hash: str,
        signature: str,
        now: int,
    ) -> dict[str, Any]:
        record = self._get_record(escrow_id)

        if caller != record.reviewer_id:
            raise ValueError("Only the assigned reviewer can submit a review")
        if record.status != EscrowStatus.OPEN:
            raise ValueError("Escrow is not open for review submission")
        if now >= record.expires_at:
            raise ValueError("Review submission deadline has expired")
        if not re.fullmatch(r"0x[a-fA-F0-9]{64}", report_hash):
            raise ValueError("report_hash must be a 32-byte 0x-prefixed hex value")
        if not signature.strip():
            raise ValueError("A signature payload must be supplied")

        record.report_hash = report_hash
        record.signature_supplied = True
        # The mock records presence only; it cannot validate a real signature.
        record.signature_cryptographically_verified = False
        record.status = EscrowStatus.REVIEW_SUBMITTED
        return self.get_escrow(escrow_id)

    def claim_bounty(
        self,
        *,
        escrow_id: str,
        caller: str,
    ) -> dict[str, Any]:
        record = self._get_record(escrow_id)

        if caller != record.reviewer_id:
            raise ValueError("Only the assigned reviewer can claim the bounty")
        if record.status != EscrowStatus.REVIEW_SUBMITTED:
            raise ValueError("A submitted review is required before claiming")

        record.status = EscrowStatus.CLAIMED
        return self.get_escrow(escrow_id)

    def refund_primary(
        self,
        *,
        escrow_id: str,
        caller: str,
        now: int,
    ) -> dict[str, Any]:
        record = self._get_record(escrow_id)

        if caller != record.primary_agent:
            raise ValueError("Only the primary agent can request a refund")
        if record.status != EscrowStatus.OPEN:
            raise ValueError("Only an open escrow can be refunded")
        if now < record.expires_at:
            raise ValueError("Escrow has not expired yet")

        record.status = EscrowStatus.REFUNDED
        return self.get_escrow(escrow_id)

    def get_escrow(self, escrow_id: str) -> dict[str, Any]:
        record = self._get_record(escrow_id)
        return {
            "is_mock": True,
            "escrow_id": record.escrow_id,
            "primary_agent": record.primary_agent,
            "reviewer_id": record.reviewer_id,
            "amount_units": record.amount_units,
            "expires_at": record.expires_at,
            "status": record.status.value,
            "report_hash": record.report_hash,
            "signature_supplied": record.signature_supplied,
            "signature_cryptographically_verified": (
                record.signature_cryptographically_verified
            ),
            "on_chain_transaction": None,
        }

    def _get_record(self, escrow_id: str) -> EscrowRecord:
        try:
            return self._records[escrow_id]
        except KeyError as exc:
            raise ValueError(f"Unknown escrow_id: {escrow_id}") from exc
