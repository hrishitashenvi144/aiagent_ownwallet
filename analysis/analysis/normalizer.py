import re
from pathlib import PurePosixPath
from typing import Any, ClassVar


class FindingsNormalizer:
    """Convert analyzer output into AuditAgent Finding objects."""

    SEVERITY_MAP: ClassVar[dict[str, str]] = {
        "High": "High",
        "Medium": "Medium",
        "Low": "Low",
        "Informational": "Informational",
        "Optimization": "Informational",
    }

    @staticmethod
    def _get_function_element(elements: list[dict[str, Any]]) -> dict[str, Any]:
        """Find the function element in Slither's detector output."""
        for element in elements:
            if element.get("type") == "function":
                return element

        return elements[0] if elements else {}

    @staticmethod
    def _get_file_path(elements: list[dict[str, Any]]) -> str:
        """Convert the analyzer path into a repository-relative path."""
        for element in elements:
            mapping = element.get("source_mapping", {})

            raw_path = (
                mapping.get("filename_absolute")
                or mapping.get("filename_relative")
            )

            if not raw_path:
                continue

            normalized = raw_path.replace("\\", "/")
            path_parts = PurePosixPath(normalized).parts

            # Preserve the contracts/ directory when present.
            if "contracts" in path_parts:
                index = path_parts.index("contracts")
                return "/".join(path_parts[index:])

            # Slither runs against /contracts inside our Docker container.
            if normalized.startswith("/contracts/"):
                return normalized[len("/contracts/"):]

            return PurePosixPath(normalized).name

        return "unknown.sol"

    @staticmethod
    def _get_location(
        function_element: dict[str, Any],
        elements: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Extract contract, function and source line information."""
        mapping = function_element.get("source_mapping", {})
        lines = mapping.get("lines", [])

        valid_lines = [
            line for line in lines
            if isinstance(line, int) and line > 0
        ]

        start_line = min(valid_lines) if valid_lines else 1
        end_line = max(valid_lines) if valid_lines else start_line

        type_fields = function_element.get("type_specific_fields", {})
        parent = type_fields.get("parent", {})

        contract_name = parent.get("name", "UnknownContract")

        function_details = type_fields.get("signature", {})
        function_name = (
            function_details
            if isinstance(function_details, str)
            else function_element.get("name", "unknown()")
        )

        return {
            "file": FindingsNormalizer._get_file_path(elements),
            "contract_name": contract_name,
            "function_name": function_name,
            "start_line": start_line,
            "end_line": end_line,
        }

    @staticmethod
    def _suggest_fix(check: str) -> str:
        """Provide basic remediation guidance based on detector type."""
        check_lower = check.lower()

        if "reentrancy" in check_lower:
            return (
                "Apply the Checks-Effects-Interactions pattern. "
                "Update contract state before external calls and consider "
                "using OpenZeppelin ReentrancyGuard."
            )

        if "low-level-call" in check_lower:
            return (
                "Check the return value of low-level calls and handle "
                "failed external calls safely."
            )

        if "solc-version" in check_lower:
            return (
                "Review the compiler version constraint and use a "
                "compiler release with appropriate security fixes."
            )

        return (
            "Review the detector documentation and inspect the "
            "reported code path before applying a suitable fix."
        )

    @staticmethod
    def normalize_slither_issue(
        issue: dict[str, Any]
    ) -> dict[str, Any]:
        """Convert one Slither detector result into a Finding object."""

        check = issue.get("check", "unknown-vulnerability")
        impact = issue.get("impact", "Informational")
        confidence = issue.get("confidence", "Medium")
        description = issue.get(
            "description",
            "Potential issue detected by Slither.",
        )

        # Preserve Slither's impact instead of automatically
        # upgrading every reentrancy finding to Critical.
        severity = FindingsNormalizer.SEVERITY_MAP.get(
            impact, "Informational"
        )

        elements = issue.get("elements", [])

        function_element = FindingsNormalizer._get_function_element(
            elements
        )

        location = FindingsNormalizer._get_location(
            function_element, elements
        )

        valid_confidence = (
            confidence if confidence in ("High", "Medium", "Low")
            else "Medium"
        )

        # Use AST element names as supporting evidence.
        evidence_parts = [
            element.get("name", "")
            for element in elements
            if element.get("type") != "function"
            and element.get("name")
        ]

        evidence = (
            "; ".join(evidence_parts)
            if evidence_parts
            else description[:500]
        )

        # Create a deterministic identifier.
        id_source = (
            f"{check}-{location['file']}-"
            f"{location['function_name']}-"
            f"{location['start_line']}"
        )

        finding_id = "SLITHER-" + re.sub(
            r"[^A-Z0-9]+",
            "-",
            id_source.upper(),
        ).strip("-")

        return {
            "id": finding_id,
            "title": f"Slither: {check.replace('-', ' ').title()}",
            "severity": severity,
            "confidence": valid_confidence,
            "location": location,
            "evidence": evidence,
            "explanation": description,
            "suggested_fix": FindingsNormalizer._suggest_fix(check),
            "tool_source": "slither",
            "verified": False,
            "poc_path": "",
        }

    @staticmethod
    def normalize_slither_output(
        output: dict[str, Any]
    ) -> list[dict[str, Any]]:
        """Normalize all detector results in Slither's JSON output."""

        if not isinstance(output, dict):
            raise TypeError("Slither output must be a JSON object.")

        if output.get("success") is False:
            raise ValueError(
                f"Slither analysis failed: {output.get('error', 'Unknown error')}"
            )

        results = output.get("results", {})
        detectors = results.get("detectors", [])

        if not isinstance(detectors, list):
            raise TypeError("Slither detectors must be a list.")

        return [
            FindingsNormalizer.normalize_slither_issue(detector)
            for detector in detectors
        ]
