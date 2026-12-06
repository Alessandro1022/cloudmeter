"""Kommandon för CloudMeter-workers.

    python -m cloudmeter_workers forecast            # prognos + seedbarhet + uppdragsförslag
    python -m cloudmeter_workers chirps-daily --days 10
    python -m cloudmeter_workers chirps-monthly --start 1991-01 --end 2026-11
"""
from __future__ import annotations

import argparse
import sys
from datetime import date, datetime, timedelta, timezone

from . import chirps, config, db, forecast, seedability


def cmd_forecast(_: argparse.Namespace) -> None:
    cells = config.load_grid()
    client = db.client()
    with db.logged_run(client, "forecast") as state:
        rows, dropped = forecast.fetch_all(cells)
        written = db.upsert(client, "forecast_hourly", rows, on_conflict="cell_id,valid_time")
        scored = seedability.score_rows(rows)
        now = datetime.now(timezone.utc).isoformat()
        written += db.upsert(
            client,
            "seedability",
            ({**s, "computed_at": now} for s in scored),
            on_conflict="cell_id,valid_time",
        )
        land = {c.id for c in cells if c.land_frac >= 0.3}  # seedning bara över land
        future = [s for s in scored if s["valid_time"] >= now[:16] and s["cell_id"] in land]
        missions = seedability.propose_missions(
            future, config.MISSION_MIN_SCORE, config.MISSION_MAX_PER_RUN, config.CONTROL_FRACTION
        )
        if missions:
            # ignore_duplicates: ett redan föreslaget tillfälle slumpas aldrig om.
            client.table("missions").upsert(
                missions, on_conflict="cell_id,planned_time", ignore_duplicates=True
            ).execute()
        state["rows"] = written
        state["message"] = f"{len(cells)} celler, {len(missions)} uppdragsförslag" + (
            f", saknade variabler: {', '.join(dropped)}" if dropped else ""
        )
        print(state["message"])


def cmd_chirps_daily(args: argparse.Namespace) -> None:
    cells = config.load_grid()
    client = db.client()
    today = date.today()
    with db.logged_run(client, "chirps-daily") as state:
        missing = []
        for back in range(args.days, 0, -1):
            day = today - timedelta(days=back)
            try:
                rows = chirps.daily_rows(day, cells)
            except chirps.NotAvailable:
                missing.append(day.isoformat())
                continue
            state["rows"] += db.upsert(client, "rainfall_daily", rows, on_conflict="cell_id,day,source")
            print(f"{day}: {len(rows)} celler")
        if missing:
            state["message"] = f"Saknas ännu: {', '.join(missing)}"


def _months(start: str, end: str):
    y, m = map(int, start.split("-"))
    ey, em = map(int, end.split("-"))
    while (y, m) <= (ey, em):
        yield y, m
        m += 1
        if m == 13:
            y, m = y + 1, 1


def cmd_chirps_monthly(args: argparse.Namespace) -> None:
    cells = config.load_grid()
    client = db.client()
    with db.logged_run(client, "chirps-monthly") as state:
        missing = []
        for y, m in _months(args.start, args.end):
            try:
                rows = chirps.monthly_rows(y, m, cells)
            except chirps.NotAvailable:
                missing.append(f"{y}-{m:02d}")
                continue
            state["rows"] += db.upsert(client, "rainfall_monthly", rows, on_conflict="cell_id,month,source")
            print(f"{y}-{m:02d}: {len(rows)} celler")
        if missing:
            state["message"] = f"Saknas: {', '.join(missing)}"


def default_month_range() -> tuple[str, str]:
    """De senaste tre avslutade månaderna."""
    today = date.today().replace(day=1)
    end = today - timedelta(days=1)
    start = (end.replace(day=1) - timedelta(days=62)).replace(day=1)
    return f"{start.year}-{start.month:02d}", f"{end.year}-{end.month:02d}"


def cmd_global(args: argparse.Namespace) -> None:
    from . import global_gfs

    client = db.client()
    with db.logged_run(client, "global") as state:
        state["message"] = global_gfs.run(client, debug=args.debug)
        state["rows"] = len(global_gfs.HOURS)
        print(state["message"])


def cmd_ls_url(args: argparse.Namespace) -> None:
    """Felsökning: listar länkar i en katalogsida (t.ex. CHC:s datakatalog)."""
    import re

    import requests

    for url in args.urls:
        resp = requests.get(url, timeout=60)
        print(f"== {url} -> {resp.status_code}")
        links = re.findall(r'href="([^"?#]+)"', resp.text)
        print("\n".join(links[: args.limit]))
        if len(links) > args.limit:
            print(f"... ({len(links)} länkar totalt, sista: {links[-1]})")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="cloudmeter_workers")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("forecast").set_defaults(func=cmd_forecast)
    p_daily = sub.add_parser("chirps-daily")
    p_daily.add_argument("--days", type=int, default=10)
    p_daily.set_defaults(func=cmd_chirps_daily)
    start, end = default_month_range()
    p_month = sub.add_parser("chirps-monthly")
    p_month.add_argument("--start", default=start, help="ÅÅÅÅ-MM")
    p_month.add_argument("--end", default=end, help="ÅÅÅÅ-MM")
    p_month.set_defaults(func=cmd_chirps_monthly)
    p_glob = sub.add_parser("global")
    p_glob.add_argument("--debug", action="store_true")
    p_glob.set_defaults(func=cmd_global)
    p_ls = sub.add_parser("ls-url")
    p_ls.add_argument("urls", nargs="+")
    p_ls.add_argument("--limit", type=int, default=40)
    p_ls.set_defaults(func=cmd_ls_url)
    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    sys.exit(main())
