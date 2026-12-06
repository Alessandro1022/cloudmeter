"""Global väderdata: hämtar NOAA GFS (1°) direkt från NOMADS och lägger ut kompakta
binärfiler i Supabase Storage som webbkartan läser.

Format per tidssteg (gzip): för varje variabel i manifestets ordning, 360 × 181 byte (uint8),
rad för rad från 90°N till 90°S och kolumn för kolumn från 180°V till 179°Ö.
Avkodning: t = b / 255; för "sqrt" t = t²; värde = min + t · (max − min).
"""
from __future__ import annotations

import gzip
import json
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Callable

import numpy as np
import requests

NOMADS_FILTER = "https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl"
NOMADS_PROD = "https://nomads.ncep.noaa.gov/pub/data/nccf/com/gfs/prod"
BUCKET = "weather"
PREFIX = "gfs"
NX, NY = 360, 181
HOURS = list(range(0, 73, 3))

FILTER_VARS = ["TMP", "RH", "UGRD", "VGRD", "TCDC", "PRATE", "CAPE", "PRMSL"]
FILTER_LEVELS = [
    "2_m_above_ground",
    "10_m_above_ground",
    "850_mb",
    "250_mb",
    "entire_atmosphere",
    "surface",
    "mean_sea_level",
]


@dataclass(frozen=True)
class Var:
    key: str
    match: Callable[[object], bool]
    vmin: float
    vmax: float
    transform: str = "lin"  # "lin" eller "sqrt"
    convert: Callable[[np.ndarray], np.ndarray] = lambda a: a
    unit: str = ""


def _lvl(g, kind: str, level: int | None = None) -> bool:
    return getattr(g, "typeOfLevel", "") == kind and (level is None or getattr(g, "level", None) == level)


VARS: list[Var] = [
    Var("t2m", lambda g: g.shortName == "2t", -60, 50, convert=lambda a: a - 273.15, unit="°C"),
    Var("rh2m", lambda g: g.shortName in ("2r", "r") and _lvl(g, "heightAboveGround", 2), 0, 100, unit="%"),
    Var("u10", lambda g: g.shortName == "10u", -40, 40, unit="m/s"),
    Var("v10", lambda g: g.shortName == "10v", -40, 40, unit="m/s"),
    Var("u850", lambda g: g.shortName == "u" and _lvl(g, "isobaricInhPa", 850), -50, 50, unit="m/s"),
    Var("v850", lambda g: g.shortName == "v" and _lvl(g, "isobaricInhPa", 850), -50, 50, unit="m/s"),
    Var("u250", lambda g: g.shortName == "u" and _lvl(g, "isobaricInhPa", 250), -100, 100, unit="m/s"),
    Var("v250", lambda g: g.shortName == "v" and _lvl(g, "isobaricInhPa", 250), -100, 100, unit="m/s"),
    Var("tcc", lambda g: g.shortName == "tcc" and "tmosphere" in getattr(g, "typeOfLevel", ""), 0, 100, unit="%"),
    Var("prate", lambda g: g.shortName == "prate", 0, 30, "sqrt", convert=lambda a: a * 3600, unit="mm/h"),
    Var("cape", lambda g: g.shortName == "cape" and _lvl(g, "surface"), 0, 5000, "sqrt", unit="J/kg"),
    Var("mslp", lambda g: g.shortName == "prmsl", 950, 1050, convert=lambda a: a / 100, unit="hPa"),
]


def encode(values: np.ndarray, var: Var) -> bytes:
    t = (np.nan_to_num(values, nan=var.vmin) - var.vmin) / (var.vmax - var.vmin)
    t = np.clip(t, 0, 1)
    if var.transform == "sqrt":
        t = np.sqrt(t)
    return np.round(t * 255).astype(np.uint8).tobytes()


def decode(raw: bytes, var: Var) -> np.ndarray:
    t = np.frombuffer(raw, dtype=np.uint8).astype("float64") / 255
    if var.transform == "sqrt":
        t = t**2
    return (var.vmin + t * (var.vmax - var.vmin)).reshape(NY, NX)


def to_grid(values: np.ndarray) -> np.ndarray:
    """GFS: lat 90→-90, lon 0→359. Vrid så att kolumn 0 är 180°V."""
    arr = np.asarray(values, dtype="float64")
    if arr.shape != (NY, NX):
        raise ValueError(f"Oväntad rasterstorlek {arr.shape}")
    return np.roll(arr, NX // 2, axis=1)


def pack_step(messages: list) -> tuple[bytes, list[str]]:
    """Plockar ut variablerna ur GRIB-meddelandena och packar dem. Returnerar (bytes, saknade)."""
    out = bytearray()
    missing: list[str] = []
    for var in VARS:
        msg = next((g for g in messages if _safe(var.match, g)), None)
        if msg is None:
            missing.append(var.key)
            grid = np.full((NY, NX), var.vmin)
        else:
            grid = var.convert(to_grid(msg.values))
        out += encode(grid, var)
    return gzip.compress(bytes(out), compresslevel=9), missing


def _safe(fn, g) -> bool:
    try:
        return bool(fn(g))
    except Exception:  # noqa: BLE001 – meddelanden saknar ibland nycklar
        return False


def _get(url: str, params: dict | None = None, method: str = "GET", attempts: int = 6) -> requests.Response:
    last: Exception | None = None
    for i in range(attempts):
        try:
            resp = requests.request(method, url, params=params, timeout=120)
            if resp.status_code in (429, 500, 502, 503, 504):
                raise requests.HTTPError(str(resp.status_code), response=resp)
            return resp
        except (requests.ConnectionError, requests.Timeout, requests.HTTPError) as err:
            last = err
            time.sleep(min(90, 5 * 2**i))
    raise RuntimeError(f"NOMADS svarar inte: {last}")


def latest_cycle(now: datetime | None = None) -> datetime:
    """Senaste GFS-körningen där sista tidssteget redan finns."""
    now = now or datetime.now(timezone.utc)
    base = now.replace(minute=0, second=0, microsecond=0)
    base = base - timedelta(hours=base.hour % 6)
    for back in range(0, 5):
        cyc = base - timedelta(hours=6 * back)
        url = f"{NOMADS_PROD}/gfs.{cyc:%Y%m%d}/{cyc:%H}/atmos/gfs.t{cyc:%H}z.pgrb2.1p00.f{HOURS[-1]:03d}"
        if _get(url, method="HEAD").status_code == 200:
            return cyc
    raise RuntimeError("Hittade ingen komplett GFS-körning de senaste 24 timmarna")


def fetch_step(cycle: datetime, hour: int) -> bytes:
    params = {
        "dir": f"/gfs.{cycle:%Y%m%d}/{cycle:%H}/atmos",
        "file": f"gfs.t{cycle:%H}z.pgrb2.1p00.f{hour:03d}",
    }
    for v in FILTER_VARS:
        params[f"var_{v}"] = "on"
    for lv in FILTER_LEVELS:
        params[f"lev_{lv}"] = "on"
    resp = _get(NOMADS_FILTER, params=params)
    resp.raise_for_status()
    return resp.content


def read_grib(data: bytes) -> list:
    import tempfile

    import pygrib

    with tempfile.NamedTemporaryFile(suffix=".grb2") as f:
        f.write(data)
        f.flush()
        grbs = pygrib.open(f.name)
        msgs = []
        for g in grbs:
            g.values  # läs in värdena innan filen stängs  # noqa: B018
            msgs.append(g)
        grbs.close()
    return msgs


def manifest(cycle: datetime, folder: str, steps: list[tuple[int, str]]) -> dict:
    return {
        "run": cycle.strftime("%Y-%m-%dT%H:00:00Z"),
        "source": "NOAA GFS 1° via NOMADS",
        "folder": folder,
        "nx": NX,
        "ny": NY,
        "lon0": -180,
        "lat0": 90,
        "dlon": 1,
        "dlat": -1,
        "vars": [{"key": v.key, "min": v.vmin, "max": v.vmax, "transform": v.transform, "unit": v.unit} for v in VARS],
        "steps": [
            {"hour": h, "time": (cycle + timedelta(hours=h)).strftime("%Y-%m-%dT%H:00:00Z"), "file": name}
            for h, name in steps
        ],
    }


def run(db, debug: bool = False) -> str:
    """Hämtar senaste körningen, laddar upp och pekar om 'latest.json'. Returnerar en statusrad."""
    cycle = latest_cycle()
    folder = f"{PREFIX}/{cycle:%Y%m%d%H}"
    storage = db.storage.from_(BUCKET)
    steps: list[tuple[int, str]] = []
    missing_all: set[str] = set()
    for hour in HOURS:
        msgs = read_grib(fetch_step(cycle, hour))
        if debug and hour == 0:
            for g in msgs:
                print(f"{g.shortName!r:8} {getattr(g, 'typeOfLevel', '?')!r:22} {getattr(g, 'level', '?')!s:6} {g.name}")
        payload, missing = pack_step(msgs)
        if hour > 0:
            missing_all.update(missing)
        name = f"f{hour:03d}.bin.gz"
        storage.upload(
            f"{folder}/{name}",
            payload,
            {"content-type": "application/octet-stream", "cache-control": "86400", "upsert": "true"},
        )
        steps.append((hour, name))
        print(f"f{hour:03d}: {len(payload) // 1024} kB" + (f", saknas: {missing}" if missing else ""))
        time.sleep(1)  # var snäll mot NOMADS
    man = manifest(cycle, folder, steps)
    storage.upload(
        f"{PREFIX}/latest.json",
        json.dumps(man).encode(),
        {"content-type": "application/json", "cache-control": "120", "upsert": "true"},
    )
    _cleanup(storage, keep=folder)
    return f"GFS {man['run']}, {len(steps)} tidssteg" + (f", saknas: {sorted(missing_all)}" if missing_all else "")


def _cleanup(storage, keep: str) -> None:
    """Behåll bara den senaste och näst senaste körningen."""
    try:
        entries = storage.list(PREFIX)
        folders = sorted(e["name"] for e in entries if e.get("id") is None and e["name"].isdigit())
        for old in folders[:-2]:
            if f"{PREFIX}/{old}" == keep:
                continue
            files = storage.list(f"{PREFIX}/{old}")
            paths = [f"{PREFIX}/{old}/{f['name']}" for f in files]
            if paths:
                storage.remove(paths)
    except Exception as err:  # noqa: BLE001 – städning får aldrig fälla körningen
        print(f"Städning misslyckades: {err}")
