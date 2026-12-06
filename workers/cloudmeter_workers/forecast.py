"""Hämtar timprognos (GFS via Open-Meteo) för alla rutnätsceller, med härledda mått."""
from __future__ import annotations

import math
import re
import time
from datetime import datetime, timezone
from typing import Iterator, Sequence

import requests

from . import config
from .config import Cell

SURFACE_VARS = [
    "temperature_2m",
    "relative_humidity_2m",
    "dew_point_2m",
    "surface_pressure",
    "precipitation",
    "precipitation_probability",
    "cloud_cover",
    "cloud_cover_low",
    "cloud_cover_mid",
    "cloud_cover_high",
    "wind_speed_10m",
    "wind_direction_10m",
    "wind_gusts_10m",
    "cape",
    "lifted_index",
    "convective_inhibition",
    "freezing_level_height",
    "boundary_layer_height",
    "total_column_integrated_water_vapour",
    "visibility",
]
LEVELS = [925, 850, 700, 500]
LEVEL_FIELDS = ["temperature", "relative_humidity", "dew_point", "wind_speed", "wind_direction", "geopotential_height"]
EXTRA_LEVEL_VARS = ["cloud_cover_850hPa", "cloud_cover_700hPa", "vertical_velocity_700hPa"]

ALL_VARS = SURFACE_VARS + [f"{f}_{lvl}hPa" for lvl in LEVELS for f in LEVEL_FIELDS] + EXTRA_LEVEL_VARS

# Bakåtkompatibla kolumner i forecast_hourly (används av äldre vyer och AI-förklaringen).
LEGACY_COLUMNS = {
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

_INVALID_VAR = re.compile(r"invalid String value ([A-Za-z0-9_]+)")


def _batches(cells: Sequence[Cell], size: int) -> Iterator[Sequence[Cell]]:
    for i in range(0, len(cells), size):
        yield cells[i : i + size]


# ---------------------------------------------------------------- härledda mått

def _uv(speed: float, direction_deg: float) -> tuple[float, float]:
    """Meteorologisk riktning (varifrån vinden blåser) → u/v-komponenter."""
    rad = math.radians(direction_deg)
    return -speed * math.sin(rad), -speed * math.cos(rad)


def _dir_from_uv(u: float, v: float) -> float:
    return (math.degrees(math.atan2(-u, -v)) + 360) % 360


def _num(v: dict, key: str) -> float | None:
    x = v.get(key)
    return float(x) if isinstance(x, (int, float)) else None


def derive(v: dict) -> dict:
    """Beräknar mått som används för bedömning av seedning."""
    d: dict[str, float] = {}
    t2, td2 = _num(v, "temperature_2m"), _num(v, "dew_point_2m")
    if t2 is not None and td2 is not None:
        spread = max(0.0, t2 - td2)
        base = 125.0 * spread  # LCL-approximation (m över mark)
        d["d_dewpoint_depression_2m"] = round(spread, 1)
        d["d_cloud_base_m"] = round(base)
        d["d_cloud_base_temp"] = round(t2 - 9.8 * base / 1000, 1)
        fzl = _num(v, "freezing_level_height")
        if fzl is not None:
            d["d_warm_cloud_depth_m"] = round(max(0.0, fzl - base))

    s85, d85 = _num(v, "wind_speed_850hPa"), _num(v, "wind_direction_850hPa")
    s70, d70 = _num(v, "wind_speed_700hPa"), _num(v, "wind_direction_700hPa")
    s50, d50 = _num(v, "wind_speed_500hPa"), _num(v, "wind_direction_500hPa")
    if None not in (s85, d85, s50, d50):
        u1, v1 = _uv(s85, d85)
        u2, v2 = _uv(s50, d50)
        d["d_shear_850_500"] = round(math.hypot(u2 - u1, v2 - v1), 1)
        comps = [(u1, v1), (u2, v2)]
        if None not in (s70, d70):
            comps.append(_uv(s70, d70))
        um = sum(c[0] for c in comps) / len(comps)
        vm = sum(c[1] for c in comps) / len(comps)
        d["d_steering_wind"] = round(math.hypot(um, vm), 1)
        d["d_steering_dir"] = round(_dir_from_uv(um, vm))

    rhs = [_num(v, f"relative_humidity_{p}hPa") for p in (850, 700, 500)]
    if all(x is not None for x in rhs):
        d["d_rh_mean_850_500"] = round(sum(rhs) / 3)

    t85, t70, t50 = (_num(v, f"temperature_{p}hPa") for p in (850, 700, 500))
    td85, td70 = _num(v, "dew_point_850hPa"), _num(v, "dew_point_700hPa")
    if None not in (t85, t50, td85, t70, td70):
        d["d_k_index"] = round((t85 - t50) + td85 - (t70 - td70), 1)
    if None not in (t85, td85, t50):
        d["d_total_totals"] = round(t85 + td85 - 2 * t50, 1)
    z85, z50 = _num(v, "geopotential_height_850hPa"), _num(v, "geopotential_height_500hPa")
    if None not in (t85, t50, z85, z50) and z50 > z85:
        d["d_lapse_rate_850_500"] = round((t85 - t50) / ((z50 - z85) / 1000), 2)
    return d


# ---------------------------------------------------------------- hämtning

def _get_with_backoff(params: dict, attempts: int = 6) -> requests.Response:
    """Open-Meteo räknar anrop per plats och var 10:e variabel (gratis: 600/min). Vid 429 väntar vi ut minuten."""
    for attempt in range(attempts):
        resp = requests.get(config.OPEN_METEO_URL, params=params, timeout=180)
        if resp.status_code != 429:
            return resp
        wait = float(resp.headers.get("Retry-After") or 65)
        print(f"Open-Meteo 429 – väntar {wait:.0f} s (försök {attempt + 1}/{attempts})")
        time.sleep(wait)
    return resp


def fetch_batch(cells: Sequence[Cell], variables: list[str]) -> tuple[list[dict], list[str]]:
    """Hämtar en batch. Okända variabler plockas bort automatiskt och försöket görs om."""
    variables = list(variables)
    dropped: list[str] = []
    for _ in range(len(variables)):
        params = {
            "latitude": ",".join(f"{c.lat:.3f}" for c in cells),
            "longitude": ",".join(f"{c.lon:.3f}" for c in cells),
            "hourly": ",".join(variables),
            "wind_speed_unit": "ms",
            "timezone": "UTC",
            "forecast_days": config.FORECAST_DAYS,
        }
        if config.OPEN_METEO_API_KEY:
            params["apikey"] = config.OPEN_METEO_API_KEY
        resp = _get_with_backoff(params)
        if resp.status_code == 400:
            m = _INVALID_VAR.search(resp.text)
            if m and m.group(1) in variables:
                variables.remove(m.group(1))
                dropped.append(m.group(1))
                continue
        resp.raise_for_status()
        payload = resp.json()
        if isinstance(payload, dict):
            payload = [payload]
        return parse_response(payload, cells), dropped
    raise RuntimeError("Open-Meteo avvisade alla variabler")


def parse_response(payload: list[dict], cells: Sequence[Cell]) -> list[dict]:
    if len(payload) != len(cells):
        raise ValueError(f"Open-Meteo gav {len(payload)} platser, förväntade {len(cells)}")
    run_time = datetime.now(timezone.utc).isoformat()
    rows: list[dict] = []
    for cell, loc in zip(cells, payload):
        hourly = loc["hourly"]
        names = [k for k in hourly if k != "time"]
        for i, t in enumerate(hourly["time"]):
            vars_: dict = {}
            for name in names:
                val = hourly[name][i]
                if val is not None:
                    vars_[name] = val
            vars_.update(derive(vars_))
            row = {
                "cell_id": cell.id,
                "valid_time": t + ":00Z" if len(t) == 16 else t,
                "run_time": run_time,
                "vars": vars_,
            }
            for api_name, col in LEGACY_COLUMNS.items():
                row[col] = vars_.get(api_name)
            rows.append(row)
    return rows


def fetch_all(cells: Sequence[Cell]) -> tuple[list[dict], list[str]]:
    rows: list[dict] = []
    variables = list(ALL_VARS)
    dropped_all: list[str] = []
    for i, batch in enumerate(_batches(list(cells), config.OPEN_METEO_BATCH)):
        if i > 0:
            time.sleep(config.OPEN_METEO_PAUSE_S)
        batch_rows, dropped = fetch_batch(batch, variables)
        for name in dropped:
            variables.remove(name)
        dropped_all.extend(dropped)
        rows.extend(batch_rows)
    return rows, dropped_all
