"""Supabase-anslutning för workers (service role – skriver förbi RLS)."""
from __future__ import annotations

import os
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterable, Iterator

from supabase import Client, create_client


def client() -> Client:
    url = os.environ["SUPABASE_URL"]
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    return create_client(url, key)


def upsert(db: Client, table: str, rows: Iterable[dict], on_conflict: str, chunk: int = 500) -> int:
    batch: list[dict] = []
    total = 0
    for row in rows:
        batch.append(row)
        if len(batch) >= chunk:
            db.table(table).upsert(batch, on_conflict=on_conflict).execute()
            total += len(batch)
            batch = []
    if batch:
        db.table(table).upsert(batch, on_conflict=on_conflict).execute()
        total += len(batch)
    return total


@contextmanager
def logged_run(db: Client, job: str) -> Iterator[dict]:
    """Loggar en körning i ingest_runs. Sätt state['rows'] och ev. state['message']."""
    run = db.table("ingest_runs").insert({"job": job}).execute().data[0]
    state: dict = {"rows": 0, "message": None}
    try:
        yield state
    except Exception as exc:  # noqa: BLE001 – vi loggar och kastar vidare
        db.table("ingest_runs").update(
            {"finished_at": _now(), "ok": False, "message": str(exc)[:2000], "rows_written": state["rows"]}
        ).eq("id", run["id"]).execute()
        raise
    db.table("ingest_runs").update(
        {"finished_at": _now(), "ok": True, "rows_written": state["rows"], "message": state["message"]}
    ).eq("id", run["id"]).execute()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()
