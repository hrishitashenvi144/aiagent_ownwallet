
# AuditAgent Evaluation & Benchmark Methodology

## 1. Current Evaluation Scope

The current benchmark runner evaluates Solidity contracts using the Analysis Engine's actual static-analysis pipeline.

It compares detected findings against manually labelled ground truth.

The current implementation uses three demonstration contracts:

| Contract | Expected vulnerability |
|---|---|
| SimpleReentrancy.sol | Reentrancy |
| UncheckedCall.sol | Unchecked low-level call |
| SafeVault.sol | No vulnerability |

The current dataset is an initial demonstration and is not a comprehensive smart contract security benchmark.

## 2. Implemented Evaluation Metrics

The benchmark calculates:

- True Positives (TP)
- False Positives (FP)
- False Negatives (FN)
- Precision
- Recall
- F1 Score

Precision:

Precision = TP / (TP + FP)

Recall:

Recall = TP / (TP + FN)

F1 Score:

F1 = 2 × Precision × Recall / (Precision + Recall)

## 3. Regression Thresholds

The implemented CI regression gate enforces:

| Metric | Minimum target |
|---|---:|
| Precision | 85% |
| Recall | 80% |

The benchmark exits with a non-zero status when either target is not met.

## 4. Running the Benchmark

From the repository root:

```bash
python benchmarks/runner.py --dataset benchmarks/datasets/sample_contracts --depth standard --assert-thresholds
```

The sample dataset can also be selected using:

```bash
python benchmarks/runner.py --dataset sample --assert-thresholds
```

Run benchmark unit tests:

```bash
python -m pytest benchmarks -v
```

## 5. Observed Sample Results

Latest local evaluation:

| Metric | Result |
|---|---:|
| Contracts evaluated | 3 |
| True positives | 2 |
| False positives | 0 |
| False negatives | 0 |
| Precision | 100% |
| Recall | 100% |
| F1 Score | 100% |

These results apply only to the three manually labelled demonstration contracts. They must not be interpreted as production-wide detection accuracy.

## 6. Current Limitations and Future Work

The following capabilities are not yet implemented in the current benchmark runner:

- Comparative measurements against independent Slither-only, raw-LLM and unverified-pipeline baselines.
- Evaluation across the proposed larger SWC, SmartBugs and DeFi datasets.
- False-positive rate measurement using a complete labelled dataset.
- API token cost, compute cost and operating-profit measurements.
- Exploit verification rate across a comprehensive vulnerability dataset.

Comparative baseline measurements are therefore not reported as completed results.

The current benchmark provides a reproducible starting point for evaluating the Analysis Engine. Larger labelled datasets and independently measured baselines are required before making broader performance claims.
