
import os
from typing import Any

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field

app = FastAPI(
    title="AuditAgent Reviewer Agent",
    description="Local secondary review service for AuditAgent reports.",
    version="0.1.0",
)


class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_id: str = Field(min_length=1, max_length=128)
    findings: list[dict[str, Any]] = Field(default_factory=list)


class FindingReview(BaseModel):
    finding_id: str
    status: str
    quality_score: int
    issues: list[str]


class ReviewResponse(BaseModel):
    job_id: str
    reviewer_id: str
    consensus_score: int = Field(ge=0, le=100)
    notes: str
    reviewed_findings: int
    accepted_findings: int
    flagged_findings: int
    finding_reviews: list[FindingReview]


@app.get("/health")
def health_check():
    return {"status": "healthy", "service": "reviewer-agent"}


def inspect_finding(finding: dict[str, Any]) -> FindingReview:
    issues = []
    finding_id = str(finding.get("id", "unknown"))

    evidence = str(finding.get("evidence", "")).strip()
    explanation = str(finding.get("explanation", "")).strip()
    suggested_fix = str(finding.get("suggested_fix", "")).strip()
    location = finding.get("location") or {}

    if len(evidence) < 10:
        issues.append("Evidence is missing or too short.")

    if len(explanation) < 20:
        issues.append("Explanation is missing or insufficient.")

    if not suggested_fix:
        issues.append("No remediation suggestion was provided.")

    if not location.get("file"):
        issues.append("Source file location is missing.")

    start_line = location.get("start_line")
    end_line = location.get("end_line")

    if not isinstance(start_line, int) or start_line < 1:
        issues.append("Start line is invalid.")

    if not isinstance(end_line, int) or end_line < 1:
        issues.append("End line is invalid.")
    elif isinstance(start_line, int) and end_line < start_line:
        issues.append("End line occurs before start line.")

    if (
        finding.get("severity") in {"Critical", "High"}
        and finding.get("confidence") == "Low"
    ):
        issues.append(
            "High-impact finding has low confidence; "
            "manual verification is recommended."
        )

    quality_score = max(0, 100 - 20 * len(issues))

    return FindingReview(
        finding_id=finding_id,
        status="accepted" if not issues else "needs_manual_review",
        quality_score=quality_score,
        issues=issues,
    )


@app.post("/review", response_model=ReviewResponse)
def review_report(request: ReviewRequest):
    reviewer_id = os.getenv("REVIEWER_ID", "local-rule-reviewer")

    if not request.findings:
        return ReviewResponse(
            job_id=request.job_id,
            reviewer_id=reviewer_id,
            consensus_score=0,
            notes=(
                "No findings were supplied. The reviewer cannot establish "
                "consensus or conclude that the contract is safe."
            ),
            reviewed_findings=0,
            accepted_findings=0,
            flagged_findings=0,
            finding_reviews=[],
        )

    reviews = [
        inspect_finding(finding)
        for finding in request.findings
    ]

    accepted = sum(
        result.status == "accepted" for result in reviews
    )
    flagged = len(reviews) - accepted

    consensus_score = round(
        sum(result.quality_score for result in reviews) / len(reviews)
    )

    notes = (
        f"Reviewed {len(reviews)} findings. "
        f"{accepted} structurally complete; "
        f"{flagged} require manual verification. "
        "This local reviewer checks report completeness and consistency. "
        "It does not independently prove exploitability or run an LLM audit."
    )

    return ReviewResponse(
        job_id=request.job_id,
        reviewer_id=reviewer_id,
        consensus_score=consensus_score,
        notes=notes,
        reviewed_findings=len(reviews),
        accepted_findings=accepted,
        flagged_findings=flagged,
        finding_reviews=reviews,
    )
