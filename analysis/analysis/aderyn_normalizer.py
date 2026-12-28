from __future__ import annotations

import re
from typing import Any
from urllib.parse import unquote, urlparse


def _text(value: Any) -> str:
    if isinstance(value, dict):
        return str(value.get("text") or value.get("markdown") or "")
    return str(value or "")


def _severity(result: dict, rule: dict) -> str:
    for item in (result, rule):
        properties = item.get("properties") or {}
        value = str(
            properties.get("severity")
            or properties.get("impact")
            or ""
        ).strip().lower()

        if value in {"critical", "high", "medium", "low"}:
            return value.capitalize()
        if value in {"informational", "info"}:
            return "Informational"

    level = str(result.get("level", "warning")).lower()
    return {
        "error": "High",
        "warning": "Medium",
        "note": "Informational",
        "none": "Informational",
    }.get(level, "Medium")


def _file_path(uri: str) -> str:
    parsed = urlparse(uri)

    if parsed.scheme == "file":
        path = unquote(parsed.path)
        if re.match(r"^/[A-Za-z]:", path):
            path = path[1:]
    else:
        path = unquote(uri)

    return path.replace("\\", "/")


class AderynSarifNormalizer:
    """Normalize historical Aderyn SARIF output into AuditAgent findings.

    This accepts SARIF runs whose driver identifies as Aderyn.
    It does not execute Aderyn or depend on its retired CLI.
    """

    @staticmethod
    def normalize(raw_result: dict[str, Any]) -> list[dict[str, Any]]:
        if not isinstance(raw_result, dict):
            raise TypeError("SARIF input must be a dictionary")

        runs = raw_result.get("runs")
        if not isinstance(runs, list):
            raise TypeError("Invalid SARIF: expected a runs array")

        findings: list[dict[str, Any]] = []
        aderyn_run_found = False

        for run in runs:
            if not isinstance(run, dict):
                continue

            driver = (run.get("tool") or {}).get("driver") or {}
            tool_name = str(driver.get("name", ""))

            if "aderyn" not in tool_name.lower():
                continue

            aderyn_run_found = True
            rules = driver.get("rules") or []
            rules_by_id = {
                str(rule.get("id")): rule
                for rule in rules
                if isinstance(rule, dict) and rule.get("id") is not None
            }

            results = run.get("results") or []
            if not isinstance(results, list):
                raise TypeError("Invalid SARIF: run results must be an array")

            for index, result in enumerate(results, start=1):
                if not isinstance(result, dict):
                    continue

                rule_id = str(result.get("ruleId") or "unknown-rule")
                rule = rules_by_id.get(rule_id, {})
                locations = result.get("locations") or []

                if not locations:
                    raise ValueError(
                        f"Aderyn result {rule_id} has no source location"
                    )

                physical = (
                    (locations[0].get("physicalLocation") or {})
                    if isinstance(locations[0], dict)
                    else {}
                )
                artifact = physical.get("artifactLocation") or {}
                region = physical.get("region") or {}

                uri = artifact.get("uri")
                start_line = region.get("startLine")

                if not uri or not isinstance(start_line, int) or start_line < 1:
                    raise ValueError(
                        f"Aderyn result {rule_id} has incomplete file/line data"
                    )

                end_line = region.get("endLine")
                if not isinstance(end_line, int) or end_line < start_line:
                    end_line = start_line

                properties = result.get("properties") or {}
                rule_properties = rule.get("properties") or {}

                message = _text(result.get("message"))
                rule_description = _text(rule.get("fullDescription"))
                short_description = _text(rule.get("shortDescription"))

                title = (
                    rule.get("name")
                    or short_description
                    or rule_id
                )

                snippet = _text(region.get("snippet"))
                if not snippet:
                    snippet = "No source snippet was provided in the SARIF report."

                explanation = message or rule_description or (
                    f"Aderyn reported detector {rule_id} at the specified location."
                )

                fixes = result.get("fixes") or []
                suggested_fix = (
                    _text((fixes[0] or {}).get("description"))
                    if fixes and isinstance(fixes[0], dict)
                    else ""
                )
                if not suggested_fix:
                    suggested_fix = (
                        "Review the detector finding and apply an appropriate "
                        "remediation. No automated fix was supplied."
                    )

                function_name = (
                    properties.get("functionName")
                    or properties.get("function_name")
                    or rule_properties.get("functionName")
                )

                safe_rule_id = re.sub(
                    r"[^A-Za-z0-9]+", "-", rule_id
                ).strip("-").upper() or "UNKNOWN"

                finding = {
                    "id": f"ADERYN-{safe_rule_id}-{index:03d}",
                    "title": str(title),
                    "severity": _severity(result, rule),
                    "confidence": str(
                        properties.get("confidence")
                        or rule_properties.get("confidence")
                        or "Medium"
                    ).capitalize(),
                    "location": {
                        "file": _file_path(str(uri)),
                        "contract_name": (
                            _file_path(str(uri)).rsplit("/", 1)[-1].rsplit(".", 1)[0]
                        ),
                        "start_line": start_line,
                        "end_line": end_line,
                    },
                    "evidence": snippet,
                    "explanation": explanation,
                    "suggested_fix": suggested_fix,
                    "tool_source": "aderyn",
                }

                if function_name:
                    finding["location"]["function_name"] = str(function_name)

                findings.append(finding)

        if not aderyn_run_found:
            raise ValueError(
                "No SARIF run identified as Aderyn was found."
            )

        return findings
