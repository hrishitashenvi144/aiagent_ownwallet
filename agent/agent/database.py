"""
AuditAgent SQLite Database Subsystem
Provides persistent storage for jobs and claimed transaction hashes with strict
UNIQUE constraints to guarantee replay attack protection survives process restarts.
"""

import os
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

    def clear_all(self) -> None:
        """Clear all tables (used for test setup/isolation)."""
        with self._get_connection() as conn:
            conn.execute("DELETE FROM claimed_transactions;")
            conn.execute("DELETE FROM jobs;")
            conn.commit()
