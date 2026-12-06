"""Hämtar timprognos från Open-Meteo för alla rutnätsceller."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Iterator, Sequence

import requests

from . import config
from .config import Cell

HOURLY_VARS = {
    "wind_speed_10m": "wind_10m",
    "wind_speed_850hPa": "wind_850",
    "relative_humidity_850hPa": "rh_850",
    "relative_humidity_700hPa": "rh_700",
    "temperature_850hPa": "temp_850",
    "cloud_cover_low": "cloud_cover_low",
    "cloud_cover_mid": "cloud_cover_mid",
    "cape": "cape",
    "precipitation": "precip_mm",
}


def _batches(cells: Sequence[Cell], size: int) -> Iterator[Sequence[Cell]]:
    for i in range(0, len(cells), size):
        yield cells[i : i + size]


def fetch_batch(cells: Sequence[Cell]) -> list[dict]:
    params = {
        "latitude": ",".join(f"{c.lat:.3f}" for c in cells),
        "longitude": ",".join(f"{c.lon:.3f}" for c in cells),
        "hourly": ",".join(HOURLY_VARS),
        "wind_speed_unit": "ms",
        "timezone": "UTC",
        "forecast_days": config.FORECAST_DAYS,
    }
    if config.OPEN_METEO_API_KEY:
        params["apikey"] = config.OPEN_METEO_API_KEY
    resp = requests.get(config.OPEN_METEO_URL, params=params, timeout=120)
    resp.raise_for_status()
    payload = resp.json()
    if isinstance(payload, dict):  # en enda plats ger ett objekt, inte en lista
        payload = [payload]
    return parse_response(payload, cells)


def parse_response(payload: list[dict], cells: Sequence[Cell]) -> list[dict]:
    if len(payload) != len(cells):
        raise ValueError(f"Open-Meteo gav {len(payload)} platser, förväntade {len(cells)}")
    run_time = datetime.now(timezone.utc).isoformat()
    rows: list[dict] = []
    for cell, loc in zip(cells, payload):
        hourly = loc["hourly"]
        times = hourly["time"]
        for i, t in enumerate(times):
            row = {"cell_id": cell.id, "valid_time": t + ":00Z" if len(t) == 16 else t, "run_time": run_time}
            for api_name, col in HOURLY_VARS.items():
                values = hourly.get(api_name)
                row[col] = values[i] if values is not None else None
            rows.append(row)
    return rows


def fetch_all(cells: Sequence[Cell]) -> list[dict]:
    rows: list[dict] = []
    for batch in _batches(list(cells), config.OPEN_METEO_BATCH):
        rows.extend(fetch_batch(batch))
    return rows
