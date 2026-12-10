"""
AuditAgent SQLite Database Subsystem
Provides persistent storage for jobs and claimed transaction hashes with strict
UNIQUE constraints to guarantee replay attack protection survives process restarts.
"""

import os
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Dict, Any, List

class JobDatabase:
    """
    Manages SQLite database storage for AuditAgent:
    - claimed_transactions: enforces UNIQUE constraint on tx_hash for restart-proof replay defense
    - jobs: persists job lifecycle state and enforces UNIQUE constraint on tx_hash
    """

    def __init__(self, db_path: Optional[str] = None):
        if db_path is None:
            # Default to auditagent.db in the workspace or configured path
            db_path = os.getenv("DATABASE_PATH", "auditagent.db")
        self.db_path = str(db_path)
        self._init_db()

    def _get_connection(self) -> sqlite3.Connection:
        """Create a new SQLite connection with foreign keys and row factory."""
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def _init_db(self) -> None:
        """Initialize database schema with strict UNIQUE constraints."""
        # Ensure parent directory exists if a directory path was provided
        parent_dir = Path(self.db_path).parent
        if parent_dir and not parent_dir.exists():
            parent_dir.mkdir(parents=True, exist_ok=True)

        with self._get_connection() as conn:
            # 1. Claimed Transactions: tx_hash PRIMARY KEY enforces strict uniqueness across restarts
            conn.execute("""
                CREATE TABLE IF NOT EXISTS claimed_transactions (
                    tx_hash TEXT PRIMARY KEY COLLATE NOCASE,
                    job_id TEXT,
                    amount_raw TEXT,
                    claimed_at TEXT NOT NULL
                );
            """)

            # 2. Jobs: persists job records and enforces UNIQUE constraint on tx_hash
            conn.execute("""
                CREATE TABLE IF NOT EXISTS jobs (
                    job_id TEXT PRIMARY KEY,
                    customer_address TEXT NOT NULL,
                    contract_source TEXT NOT NULL,
                    scan_depth TEXT NOT NULL,
                    quote_amount TEXT NOT NULL,
                    tx_hash TEXT UNIQUE COLLATE NOCASE,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    error_message TEXT
                );
            """)

            # 3. Step Traces: full execution observability per agent step
            conn.execute("""
                CREATE TABLE IF NOT EXISTS step_traces (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    job_id TEXT NOT NULL,
                    step_number INTEGER NOT NULL,
                    state TEXT NOT NULL,
                    tool_call TEXT,
                    tool_input TEXT,
                    tool_output TEXT,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    cost_usd REAL NOT NULL DEFAULT 0.0,
                    tokens_used INTEGER,
                    model_routed TEXT,
                    rationale TEXT NOT NULL,
                    timestamp TEXT NOT NULL
                );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_step_traces_job ON step_traces(job_id, step_number);")

            # 4. Job Outcomes: economic & quality memory per completed/failed job
            conn.execute("""
                CREATE TABLE IF NOT EXISTS job_outcomes (
                    job_id TEXT PRIMARY KEY,
                    contract_archetype TEXT NOT NULL DEFAULT 'General',
                    lines_of_code INTEGER NOT NULL DEFAULT 0,
                    external_calls INTEGER NOT NULL DEFAULT 0,
                    has_proxy INTEGER NOT NULL DEFAULT 0,
                    scan_depth TEXT NOT NULL,
                    findings_count INTEGER NOT NULL DEFAULT 0,
                    verified_count INTEGER NOT NULL DEFAULT 0,
                    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                    actual_cost_usd REAL NOT NULL DEFAULT 0.0,
                    revenue_usdc REAL NOT NULL DEFAULT 0.0,
                    net_profit_usd REAL NOT NULL DEFAULT 0.0,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
            """)

            # 5. Tier Cost History: rolling cost averages per tier for dynamic pricing
            conn.execute("""
                CREATE TABLE IF NOT EXISTS tier_cost_history (
                    scan_depth TEXT PRIMARY KEY,
                    job_count INTEGER NOT NULL DEFAULT 0,
                    total_estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                    total_actual_cost_usd REAL NOT NULL DEFAULT 0.0,
                    avg_estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                    avg_actual_cost_usd REAL NOT NULL DEFAULT 0.0,
                    avg_margin_ratio REAL NOT NULL DEFAULT 0.5,
                    updated_at TEXT NOT NULL
                );
            """)

            # 6. Tool Results: per-tool execution history for spend-or-skip planning
            conn.execute("""
                CREATE TABLE IF NOT EXISTS tool_results (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    job_id TEXT NOT NULL,
                    tool_name TEXT NOT NULL,
                    contract_archetype TEXT NOT NULL DEFAULT 'General',
                    success INTEGER NOT NULL DEFAULT 1,
                    findings_count INTEGER NOT NULL DEFAULT 0,
                    verified_count INTEGER NOT NULL DEFAULT 0,
                    cost_usd REAL NOT NULL DEFAULT 0.0,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
            """)

            # 7. Reports: assembled security reports persisted per job_id
            conn.execute("""
                CREATE TABLE IF NOT EXISTS reports (
                    job_id TEXT PRIMARY KEY,
                    report_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
            """)
            conn.commit()

    def is_tx_claimed(self, tx_hash: str) -> bool:
        """Check if a transaction hash has already been registered in SQLite."""
        clean_hash = tx_hash.strip().lower()
        with self._get_connection() as conn:
            cursor = conn.execute(
                "SELECT 1 FROM claimed_transactions WHERE tx_hash = ? LIMIT 1;",
                (clean_hash,)
            )
            return cursor.fetchone() is not None

    def record_claimed_tx(
        self,
        tx_hash: str,
        job_id: Optional[str] = None,
        amount_raw: Optional[str] = None
    ) -> None:
        """
        Record a claimed transaction hash in SQLite.
        Raises sqlite3.IntegrityError if tx_hash already exists (UNIQUE constraint).
        """
        clean_hash = tx_hash.strip().lower()
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._get_connection() as conn:
            conn.execute(
                """
                INSERT INTO claimed_transactions (tx_hash, job_id, amount_raw, claimed_at)
                VALUES (?, ?, ?, ?);
                """,
                (clean_hash, job_id, amount_raw, now_iso)
            )
            conn.commit()

    def save_job(self, job_dict: Dict[str, Any]) -> None:
        """Insert or update a job record in SQLite."""
        with self._get_connection() as conn:
            conn.execute(
                """
                INSERT INTO jobs (
                    job_id, customer_address, contract_source, scan_depth,
                    quote_amount, tx_hash, status, created_at, updated_at, error_message
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(job_id) DO UPDATE SET
                    customer_address=excluded.customer_address,
                    contract_source=excluded.contract_source,
                    scan_depth=excluded.scan_depth,
                    quote_amount=excluded.quote_amount,
                    tx_hash=excluded.tx_hash,
                    status=excluded.status,
                    updated_at=excluded.updated_at,
                    error_message=excluded.error_message;
                """,
                (
                    job_dict["job_id"],
                    job_dict["customer_address"],
                    job_dict["contract_source"],
                    job_dict["scan_depth"],
                    str(job_dict.get("quote_amount", "")),
                    job_dict.get("tx_hash"),
                    job_dict["status"],
                    job_dict["created_at"],
                    job_dict["updated_at"],
                    job_dict.get("error_message")
                )
            )
            conn.commit()

    def get_job(self, job_id: str) -> Optional[Dict[str, Any]]:
        """Retrieve a job by job_id from SQLite."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                "SELECT * FROM jobs WHERE job_id = ?;",
                (job_id,)
            )
            row = cursor.fetchone()
            if row is None:
                return None
            return dict(row)

    def list_jobs(self) -> List[Dict[str, Any]]:
        """Retrieve all jobs ordered by created_at descending."""
        with self._get_connection() as conn:
            cursor = conn.execute("SELECT * FROM jobs ORDER BY created_at DESC;")
            return [dict(row) for row in cursor.fetchall()]

    # -------------------------------------------------------------------------
    # Execution Trace Persistence
    # -------------------------------------------------------------------------

    def save_traces(self, job_id: str, traces: List[Dict[str, Any]]) -> None:
        """Persist ordered step traces for a job (replacing prior traces for that job_id)."""
        with self._get_connection() as conn:
            conn.execute("DELETE FROM step_traces WHERE job_id = ?;", (job_id,))
            for trace in traces:
                tool_in = trace.get("tool_input")
                tool_out = trace.get("tool_output")
                conn.execute(
                    """
                    INSERT INTO step_traces (
                        job_id, step_number, state, tool_call, tool_input, tool_output,
                        latency_ms, cost_usd, tokens_used, model_routed, rationale, timestamp
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    (
                        job_id,
                        int(trace.get("step_number", 0)),
                        trace["state"],
                        trace.get("tool_call"),
                        json.dumps(tool_in) if tool_in is not None else None,
                        json.dumps(tool_out) if tool_out is not None else None,
                        int(trace.get("latency_ms", 0)),
                        float(trace.get("cost_usd", 0.0)),
                        trace.get("tokens_used"),
                        trace.get("model_routed"),
                        trace.get("rationale", ""),
                        trace.get("timestamp") or datetime.now(timezone.utc).isoformat(),
                    ),
                )
            conn.commit()

    def get_traces(self, job_id: str) -> List[Dict[str, Any]]:
        """Load persisted step traces for a job ordered by step_number."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                """
                SELECT step_number, state, tool_call, tool_input, tool_output,
                       latency_ms, cost_usd, tokens_used, model_routed, rationale, timestamp
                FROM step_traces
                WHERE job_id = ?
                ORDER BY step_number ASC, id ASC;
                """,
                (job_id,),
            )
            results: List[Dict[str, Any]] = []
            for row in cursor.fetchall():
                item = dict(row)
                if item["tool_input"] is not None:
                    item["tool_input"] = json.loads(item["tool_input"])
                if item["tool_output"] is not None:
                    item["tool_output"] = json.loads(item["tool_output"])
                results.append(item)
            return results

    # -------------------------------------------------------------------------
    # Agent Memory: Job Outcomes, Tier Cost History, Tool Results, PnL
    # -------------------------------------------------------------------------

    def record_tool_result(
        self,
        job_id: str,
        tool_name: str,
        contract_archetype: str = "General",
        success: bool = True,
        findings_count: int = 0,
        verified_count: int = 0,
        cost_usd: float = 0.0,
        latency_ms: int = 0,
    ) -> None:
        """Persist a single tool invocation result into memory."""
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._get_connection() as conn:
            conn.execute(
                """
                INSERT INTO tool_results (
                    job_id, tool_name, contract_archetype, success,
                    findings_count, verified_count, cost_usd, latency_ms, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    job_id,
                    tool_name,
                    contract_archetype,
                    1 if success else 0,
                    findings_count,
                    verified_count,
                    float(cost_usd),
                    int(latency_ms),
                    now_iso,
                ),
            )
            conn.commit()

    def get_tool_stats(
        self,
        tool_name: str,
        contract_archetype: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Return historical count, avg cost, and finding rate for a tool."""
        with self._get_connection() as conn:
            if contract_archetype:
                cursor = conn.execute(
                    """
                    SELECT COUNT(*) AS cnt,
                           COALESCE(AVG(cost_usd), 0.0) AS avg_cost,
                           COALESCE(AVG(findings_count), 0.0) AS avg_findings,
                           COALESCE(AVG(verified_count), 0.0) AS avg_verified,
                           COALESCE(AVG(success), 1.0) AS success_rate
                    FROM tool_results
                    WHERE tool_name = ? AND contract_archetype = ?;
                    """,
                    (tool_name, contract_archetype),
                )
                row = dict(cursor.fetchone())
                if row["cnt"] > 0:
                    return row

            cursor = conn.execute(
                """
                SELECT COUNT(*) AS cnt,
                       COALESCE(AVG(cost_usd), 0.0) AS avg_cost,
                       COALESCE(AVG(findings_count), 0.0) AS avg_findings,
                       COALESCE(AVG(verified_count), 0.0) AS avg_verified,
                       COALESCE(AVG(success), 1.0) AS success_rate
                FROM tool_results
                WHERE tool_name = ?;
                """,
                (tool_name,),
            )
            return dict(cursor.fetchone())

    def record_job_outcome(
        self,
        job_id: str,
        scan_depth: str,
        revenue_usdc: float,
        estimated_cost_usd: float,
        actual_cost_usd: float,
        status: str = "delivered",
        contract_archetype: str = "General",
        lines_of_code: int = 0,
        external_calls: int = 0,
        has_proxy: bool = False,
        findings_count: int = 0,
        verified_count: int = 0,
    ) -> None:
        """Persist job outcome and refresh tier_cost_history aggregates."""
        now_iso = datetime.now(timezone.utc).isoformat()
        net_profit = round(float(revenue_usdc) - float(actual_cost_usd), 6)
        with self._get_connection() as conn:
            conn.execute(
                """
                INSERT INTO job_outcomes (
                    job_id, contract_archetype, lines_of_code, external_calls, has_proxy,
                    scan_depth, findings_count, verified_count, estimated_cost_usd,
                    actual_cost_usd, revenue_usdc, net_profit_usd, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(job_id) DO UPDATE SET
                    contract_archetype=excluded.contract_archetype,
                    lines_of_code=excluded.lines_of_code,
                    external_calls=excluded.external_calls,
                    has_proxy=excluded.has_proxy,
                    scan_depth=excluded.scan_depth,
                    findings_count=excluded.findings_count,
                    verified_count=excluded.verified_count,
                    estimated_cost_usd=excluded.estimated_cost_usd,
                    actual_cost_usd=excluded.actual_cost_usd,
                    revenue_usdc=excluded.revenue_usdc,
                    net_profit_usd=excluded.net_profit_usd,
                    status=excluded.status;
                """,
                (
                    job_id,
                    contract_archetype,
                    int(lines_of_code),
                    int(external_calls),
                    1 if has_proxy else 0,
                    scan_depth,
                    int(findings_count),
                    int(verified_count),
                    float(estimated_cost_usd),
                    float(actual_cost_usd),
                    float(revenue_usdc),
                    net_profit,
                    status,
                    now_iso,
                ),
            )

            agg = conn.execute(
                """
                SELECT COUNT(*) AS cnt,
                       COALESCE(SUM(estimated_cost_usd), 0.0) AS sum_est,
                       COALESCE(SUM(actual_cost_usd), 0.0) AS sum_act,
                       COALESCE(AVG(estimated_cost_usd), 0.0) AS avg_est,
                       COALESCE(AVG(actual_cost_usd), 0.0) AS avg_act,
                       COALESCE(SUM(revenue_usdc), 0.0) AS sum_rev
                FROM job_outcomes
                WHERE scan_depth = ?;
                """,
                (scan_depth,),
            ).fetchone()

            sum_rev = float(agg["sum_rev"])
            sum_act = float(agg["sum_act"])
            avg_margin = ((sum_rev - sum_act) / sum_rev) if sum_rev > 0 else 0.5

            conn.execute(
                """
                INSERT INTO tier_cost_history (
                    scan_depth, job_count, total_estimated_cost_usd, total_actual_cost_usd,
                    avg_estimated_cost_usd, avg_actual_cost_usd, avg_margin_ratio, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(scan_depth) DO UPDATE SET
                    job_count=excluded.job_count,
                    total_estimated_cost_usd=excluded.total_estimated_cost_usd,
                    total_actual_cost_usd=excluded.total_actual_cost_usd,
                    avg_estimated_cost_usd=excluded.avg_estimated_cost_usd,
                    avg_actual_cost_usd=excluded.avg_actual_cost_usd,
                    avg_margin_ratio=excluded.avg_margin_ratio,
                    updated_at=excluded.updated_at;
                """,
                (
                    scan_depth,
                    int(agg["cnt"]),
                    float(agg["sum_est"]),
                    sum_act,
                    float(agg["avg_est"]),
                    float(agg["avg_act"]),
                    avg_margin,
                    now_iso,
                ),
            )
            conn.commit()

    def get_tier_cost_stats(self, scan_depth: str) -> Optional[Dict[str, Any]]:
        """Return historical cost metrics for a scan tier, or None if no history."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                "SELECT * FROM tier_cost_history WHERE scan_depth = ?;",
                (scan_depth,),
            )
            row = cursor.fetchone()
            return dict(row) if row is not None else None

    def get_pnl_summary(self) -> Dict[str, Any]:
        """Compute per-job and total revenue, cost, and profit from job_outcomes."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                """
                SELECT job_id, scan_depth, status, revenue_usdc, actual_cost_usd, net_profit_usd, created_at
                FROM job_outcomes
                ORDER BY created_at DESC, rowid DESC;
                """
            )
            jobs = []
            total_rev = 0.0
            total_cost = 0.0
            for row in cursor.fetchall():
                rev = round(float(row["revenue_usdc"]), 6)
                cost = round(float(row["actual_cost_usd"]), 6)
                profit = round(float(row["net_profit_usd"]), 6)
                total_rev += rev
                total_cost += cost
                jobs.append({
                    "job_id": row["job_id"],
                    "scan_depth": row["scan_depth"],
                    "status": row["status"],
                    "revenue_usdc": rev,
                    "cost_usd": cost,
                    "profit_usd": profit,
                    "created_at": row["created_at"],
                })

            total_rev = round(total_rev, 6)
            total_cost = round(total_cost, 6)
            total_profit = round(total_rev - total_cost, 6)
            margin_pct = round((total_profit / total_rev) * 100.0, 2) if total_rev > 0 else 0.0
            return {
                "total_jobs": len(jobs),
                "total_revenue_usdc": total_rev,
                "total_cost_usd": total_cost,
                "total_profit_usd": total_profit,
                "profit_margin_pct": margin_pct,
                "jobs": jobs,
            }

    def save_report(self, job_id: str, report: Dict[str, Any]) -> None:
        """Persist assembled report JSON for a job."""
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._get_connection() as conn:
            conn.execute(
                """
                INSERT INTO reports (job_id, report_json, created_at)
                VALUES (?, ?, ?)
                ON CONFLICT(job_id) DO UPDATE SET
                    report_json=excluded.report_json;
                """,
                (job_id, json.dumps(report), now_iso),
            )
            conn.commit()

    def get_report(self, job_id: str) -> Optional[Dict[str, Any]]:
        """Retrieve persisted report JSON by job_id."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                "SELECT report_json FROM reports WHERE job_id = ?;",
                (job_id,),
            )
            row = cursor.fetchone()
            return json.loads(row["report_json"]) if row is not None else None

    def clear_all(self) -> None:
        """Clear all tables (used for test setup/isolation)."""
        with self._get_connection() as conn:
            conn.execute("DELETE FROM claimed_transactions;")
            conn.execute("DELETE FROM jobs;")
            conn.execute("DELETE FROM step_traces;")
            conn.execute("DELETE FROM job_outcomes;")
            conn.execute("DELETE FROM tier_cost_history;")
            conn.execute("DELETE FROM tool_results;")
            conn.execute("DELETE FROM reports;")
            conn.commit()
