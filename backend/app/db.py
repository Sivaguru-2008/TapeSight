"""SQLite persistence for receipts, fills, ledger entries and shadow probes."""
from __future__ import annotations

import json
import sqlite3
import threading

SCHEMA = """
CREATE TABLE IF NOT EXISTS receipts (id INTEGER PRIMARY KEY, created_ms REAL, action TEXT, status TEXT, body TEXT);
CREATE TABLE IF NOT EXISTS fills (id INTEGER PRIMARY KEY AUTOINCREMENT, receipt_id INTEGER, created_ms REAL, body TEXT);
CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, receipt_id INTEGER, kind TEXT, created_ms REAL, body TEXT);
CREATE TABLE IF NOT EXISTS probes (id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT, tick INTEGER, body TEXT);
"""


class Store:
    def __init__(self, path: str = ":memory:"):
        self.path = path
        self._lock = threading.Lock()
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.executescript(SCHEMA)
        self.conn.commit()

    def _exec(self, sql: str, args=()) -> None:
        with self._lock:
            self.conn.execute(sql, args)
            self.conn.commit()

    def upsert_receipt(self, r: dict) -> None:
        self._exec("INSERT OR REPLACE INTO receipts (id, created_ms, action, status, body) VALUES (?,?,?,?,?)",
                   (r["id"], r["created_ms"], r["action"], r["status"], json.dumps(r)))

    def add_fill(self, f: dict) -> None:
        self._exec("INSERT INTO fills (receipt_id, created_ms, body) VALUES (?,?,?)", (f.get("receipt_id"), f.get("created_ms"), json.dumps(f)))

    def add_ledger(self, e: dict) -> None:
        self._exec("INSERT INTO ledger (receipt_id, kind, created_ms, body) VALUES (?,?,?,?)",
                   (e.get("receipt_id"), e.get("kind"), e.get("created_ms"), json.dumps(e)))

    def add_probe(self, symbol: str, rec: dict) -> None:
        self._exec("INSERT INTO probes (symbol, tick, body) VALUES (?,?,?)", (symbol, rec.get("tick", 0), json.dumps(rec)))

    def receipts(self, limit: int = 100) -> list[dict]:
        with self._lock:
            rows = self.conn.execute("SELECT body FROM receipts ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [json.loads(r[0]) for r in rows]

    def ledger(self, limit: int = 1000) -> list[dict]:
        with self._lock:
            rows = self.conn.execute("SELECT body FROM ledger ORDER BY id ASC LIMIT ?", (limit,)).fetchall()
        return [json.loads(r[0]) for r in rows]

    def max_receipt_id(self) -> int:
        with self._lock:
            row = self.conn.execute("SELECT COALESCE(MAX(id), 0) FROM receipts").fetchone()
        return int(row[0] or 0)

    def clear(self) -> None:
        with self._lock:
            for t in ("receipts", "fills", "ledger", "probes"):
                self.conn.execute(f"DELETE FROM {t}")
            self.conn.commit()
