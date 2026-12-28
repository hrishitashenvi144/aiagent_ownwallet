import pytest

from analysis.aderyn_normalizer import AderynSarifNormalizer

SAMPLE_SARIF = {
    "version": "2.1.0",
    "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
    "runs": [
        {
            "tool": {
                "driver": {
                    "name": "Aderyn",
                    "rules": [
                        {
                            "id": "reentrancy-eth",
                            "name": "Reentrancy",
                            "shortDescription": {
                                "text": "External call before state update"
                            },
                            "fullDescription": {
                                "text": "A possible reentrancy issue."
                            },
                            "properties": {
                                "severity": "High"
                            }
                        }
                    ]
                }
            },
            "results": [
                {
                    "ruleId": "reentrancy-eth",
                    "level": "warning",
                    "message": {
                        "text": "External call occurs before balance update."
                    },
                    "properties": {
                        "confidence": "High",
                        "functionName": "withdraw"
                    },
                    "locations": [
                        {
                            "physicalLocation": {
                                "artifactLocation": {
                                    "uri": "src/Vault.sol"
                                },
                                "region": {
                                    "startLine": 18,
                                    "endLine": 22,
                                    "snippet": {
                                        "text": "msg.sender.call{value: amount}(\"\");"
                                    }
                                }
                            }
                        }
                    ]
                }
            ]
        }
    ]
}


def test_normalizes_aderyn_sarif_finding():
    findings = AderynSarifNormalizer.normalize(SAMPLE_SARIF)

    assert len(findings) == 1

    finding = findings[0]
    assert finding["id"] == "ADERYN-REENTRANCY-ETH-001"
    assert finding["title"] == "Reentrancy"
    assert finding["severity"] == "High"
    assert finding["confidence"] == "High"
    assert finding["tool_source"] == "aderyn"
    assert finding["location"]["file"] == "src/Vault.sol"
    assert finding["location"]["function_name"] == "withdraw"
    assert finding["location"]["start_line"] == 18
    assert finding["location"]["end_line"] == 22
    assert "msg.sender.call" in finding["evidence"]


def test_maps_sarif_level_when_severity_property_is_missing():
    report = {
        "runs": [
            {
                "tool": {"driver": {"name": "Aderyn", "rules": []}},
                "results": [
                    {
                        "ruleId": "informational-check",
                        "level": "note",
                        "message": {"text": "Informational result"},
                        "locations": [
                            {
                                "physicalLocation": {
                                    "artifactLocation": {"uri": "src/Example.sol"},
                                    "region": {"startLine": 7}
                                }
                            }
                        ]
                    }
                ]
            }
        ]
    }

    findings = AderynSarifNormalizer.normalize(report)
    assert findings[0]["severity"] == "Informational"
    assert findings[0]["location"]["end_line"] == 7


def test_empty_aderyn_report_returns_empty_findings():
    report = {
        "runs": [
            {
                "tool": {"driver": {"name": "Aderyn", "rules": []}},
                "results": []
            }
        ]
    }

    assert AderynSarifNormalizer.normalize(report) == []


def test_rejects_report_from_another_tool():
    report = {
        "runs": [
            {
                "tool": {"driver": {"name": "Slither", "rules": []}},
                "results": []
            }
        ]
    }

    with pytest.raises(ValueError, match="No SARIF run identified as Aderyn"):
        AderynSarifNormalizer.normalize(report)


def test_rejects_result_without_source_location():
    report = {
        "runs": [
            {
                "tool": {"driver": {"name": "Aderyn", "rules": []}},
                "results": [
                    {
                        "ruleId": "missing-location",
                        "message": {"text": "Missing location"},
                        "locations": []
                    }
                ]
            }
        ]
    }

    with pytest.raises(ValueError, match="no source location"):
        AderynSarifNormalizer.normalize(report)
