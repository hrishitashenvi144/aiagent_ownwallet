import pytest

from reviewer_agent.escrow_mock import EscrowStatus, MockEscrow


def create_open_escrow():
    escrow = MockEscrow()
    escrow.open_escrow(
        escrow_id="local-escrow-001",
        primary_agent="primary-agent-local",
        reviewer_id="reviewer-local",
        amount_units=5_000_000,
        expires_at=2_000,
        now=1_000,
    )
    return escrow


def test_review_submission_and_bounty_claim_lifecycle():
    escrow = create_open_escrow()

    submitted = escrow.submit_review(
        escrow_id="local-escrow-001",
        caller="reviewer-local",
        report_hash="0x" + "a" * 64,
        signature="mock-signature-payload",
        now=1_500,
    )
    assert submitted["status"] == EscrowStatus.REVIEW_SUBMITTED.value
    assert submitted["signature_supplied"] is True
    assert submitted["signature_cryptographically_verified"] is False

    claimed = escrow.claim_bounty(
        escrow_id="local-escrow-001",
        caller="reviewer-local",
    )
    assert claimed["status"] == EscrowStatus.CLAIMED.value
    assert claimed["amount_units"] == 5_000_000
    assert claimed["is_mock"] is True
    assert claimed["on_chain_transaction"] is None


def test_only_assigned_reviewer_can_submit():
    escrow = create_open_escrow()

    with pytest.raises(ValueError, match="assigned reviewer"):
        escrow.submit_review(
            escrow_id="local-escrow-001",
            caller="other-reviewer",
            report_hash="0x" + "a" * 64,
            signature="mock-signature",
            now=1_500,
        )


def test_claim_requires_submitted_review():
    escrow = create_open_escrow()

    with pytest.raises(ValueError, match="submitted review"):
        escrow.claim_bounty(
            escrow_id="local-escrow-001",
            caller="reviewer-local",
        )


def test_expired_open_escrow_can_be_refunded():
    escrow = create_open_escrow()

    refunded = escrow.refund_primary(
        escrow_id="local-escrow-001",
        caller="primary-agent-local",
        now=2_000,
    )

    assert refunded["status"] == EscrowStatus.REFUNDED.value


def test_escrow_cannot_be_refunded_before_expiry():
    escrow = create_open_escrow()

    with pytest.raises(ValueError, match="has not expired"):
        escrow.refund_primary(
            escrow_id="local-escrow-001",
            caller="primary-agent-local",
            now=1_999,
        )


def test_expired_escrow_rejects_late_review():
    escrow = create_open_escrow()

    with pytest.raises(ValueError, match="deadline has expired"):
        escrow.submit_review(
            escrow_id="local-escrow-001",
            caller="reviewer-local",
            report_hash="0x" + "a" * 64,
            signature="mock-signature",
            now=2_000,
        )


def test_invalid_hash_and_missing_signature_are_rejected():
    escrow = create_open_escrow()

    with pytest.raises(ValueError, match="32-byte"):
        escrow.submit_review(
            escrow_id="local-escrow-001",
            caller="reviewer-local",
            report_hash="not-a-hash",
            signature="mock-signature",
            now=1_500,
        )

    with pytest.raises(ValueError, match="signature payload"):
        escrow.submit_review(
            escrow_id="local-escrow-001",
            caller="reviewer-local",
            report_hash="0x" + "b" * 64,
            signature=" ",
            now=1_500,
        )


def test_duplicate_escrow_id_is_rejected():
    escrow = create_open_escrow()

    with pytest.raises(ValueError, match="already exists"):
        escrow.open_escrow(
            escrow_id="local-escrow-001",
            primary_agent="primary-agent-local",
            reviewer_id="reviewer-local",
            amount_units=1_000_000,
            expires_at=3_000,
            now=1_000,
        )


def test_double_claim_is_rejected():
    escrow = create_open_escrow()
    escrow.submit_review(
        escrow_id="local-escrow-001",
        caller="reviewer-local",
        report_hash="0x" + "c" * 64,
        signature="mock-signature",
        now=1_500,
    )
    escrow.claim_bounty(
        escrow_id="local-escrow-001",
        caller="reviewer-local",
    )

    with pytest.raises(ValueError, match="submitted review"):
        escrow.claim_bounty(
            escrow_id="local-escrow-001",
            caller="reviewer-local",
        )
