# AuditAgent Benchmark Evaluation

**Generated (UTC):** 2026-12-11T06:45:52.722383+00:00

## Dataset scope

- Contracts evaluated: **3**
- Ground-truth vulnerabilities: **2**
- Dataset: `benchmarks/datasets/sample_contracts/`

This is a small demonstration dataset containing two labelled vulnerable samples and one clean negative control. It is not a comprehensive security benchmark.

## Measured detection results

| Metric | Result |
|---|---:|
| True positives | 2 |
| False positives | 0 |
| False negatives | 0 |
| Precision | 1.0000 |
| Recall | 1.0000 |
| F1 score | 1.0000 |

## Per-contract results

| Contract | Expected | TP | FP | FN |
|---|---:|---:|---:|---:|
| SafeVault.sol | 0 | 0 | 0 | 0 |
| SimpleReentrancy.sol | 1 | 1 | 0 | 0 |
| UncheckedCall.sol | 1 | 1 | 0 | 0 |

## Execution time

- Total benchmark runtime: **5.106 seconds**
- Average runtime per contract: **1.702 seconds**

Runtime includes Docker and analyzer overhead on this machine. It is not a tier-specific latency benchmark.

## Charts

![Detection metrics](metrics.svg)

![Per-contract results](contract_results.svg)

## Limitations

- Results apply only to the included, manually labelled sample contracts.
- False-positive reduction is not reported because a separate raw-static baseline has not been measured.
- This run is not a live LLM evaluation.
- Aderyn SARIF compatibility is unit-tested; the retired Aderyn analyzer is not executed.
- The Foundry PoC is tested separately and is a deterministic offline template, not LLM-generated code.

These results are intended for an initial engineering demonstration, not a claim of production-grade audit accuracy.
