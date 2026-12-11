
import json
from copy import deepcopy
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

# Resolve the repository root independently of the current directory.
REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_DIRECTORY = REPOSITORY_ROOT / "shared" / "schemas"


def load_schema(filename: str) -> dict[str, Any]:
    """Load and verify a shared JSON schema."""

    schema_path = SCHEMA_DIRECTORY / filename

    if not schema_path.is_file():
        raise FileNotFoundError(
            f"Schema file not found: {schema_path}"
        )

    with schema_path.open("r", encoding="utf-8") as file:
        schema = json.load(file)

    Draft202012Validator.check_schema(schema)
    return schema


def _validate(
    data: dict[str, Any],
    schema: dict[str, Any],
    label: str,
) -> None:
    """Validate data and provide readable validation errors."""

    if not isinstance(data, dict):
        raise TypeError(f"{label} must be a dictionary.")

    validator = Draft202012Validator(
        schema,
        format_checker=FormatChecker(),
    )

    errors = sorted(
        validator.iter_errors(data),
        key=lambda error: tuple(
            str(part) for part in error.absolute_path
        ),
    )

    if errors:
        messages = []

        for error in errors[:10]:
            location = ".".join(
                str(part) for part in error.absolute_path
            ) or "<root>"

            messages.append(
                f"{location}: {error.message}"
            )

        raise ValueError(
            f"Invalid {label}:\n" + "\n".join(messages)
        )


def validate_finding(finding: dict[str, Any]) -> bool:
    """Validate one finding against finding.json."""

    schema = load_schema("finding.json")
    _validate(finding, schema, "Finding")

    return True


def validate_report(report: dict[str, Any]) -> bool:
    """Validate a complete report, including nested findings."""

    report_schema = deepcopy(load_schema("report.json"))
    finding_schema = load_schema("finding.json")

    # Resolve the report schema's relative finding.json reference
    # using the actual shared finding schema.
    report_schema["properties"]["findings"]["items"] = finding_schema

    Draft202012Validator.check_schema(report_schema)

    _validate(report, report_schema, "AuditReport")

    return True
