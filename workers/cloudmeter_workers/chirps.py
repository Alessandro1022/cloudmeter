"""Läser CHIRPS v3-regndata (GeoTIFF) och räknar medelvärde per rutnätscell.

Filerna läses direkt från CHC:s server med HTTP range-anrop (GDAL /vsicurl/), så bara
pixlarna över Somalia hämtas – inte hela rastern.
"""
from __future__ import annotations

import io
import time
from datetime import date
from typing import Sequence

import numpy as np
import rasterio
import requests
from rasterio.io import MemoryFile
from rasterio.windows import from_bounds

from . import config
from .config import Cell

NODATA_FLOOR = -1.0  # CHIRPS använder -9999 som nodata

GDAL_ENV = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "GDAL_HTTP_MAX_RETRY": "5",
    "GDAL_HTTP_RETRY_DELAY": "10",
    "GDAL_HTTP_TIMEOUT": "120",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    "VSI_CACHE": "TRUE",
}


class NotAvailable(Exception):
    """Filen finns inte (än) hos CHC."""


def _request(method: str, url: str, attempts: int = 5, **kw) -> requests.Response:
    """CHC:s server är ibland överbelastad – försök igen med växande väntetid."""
    last: Exception | None = None
    for i in range(attempts):
        try:
            resp = requests.request(method, url, timeout=60, **kw)
            if resp.status_code in (403, 429, 500, 502, 503, 504):
                raise requests.HTTPError(f"{resp.status_code} för {url}", response=resp)
            return resp
        except (requests.ConnectionError, requests.Timeout, requests.HTTPError) as err:
            last = err
            time.sleep(min(120, 10 * 2**i))
    raise RuntimeError(f"CHC svarar inte: {last}")


def exists(url: str) -> bool:
    resp = _request("HEAD", url, allow_redirects=True)
    if resp.status_code == 404:
        return False
    resp.raise_for_status()
    return True


def _bounds(cells: Sequence[Cell]) -> tuple[float, float, float, float]:
    b = [c.bounds for c in cells]
    return min(x[0] for x in b), min(x[1] for x in b), max(x[2] for x in b), max(x[3] for x in b)


def cell_means_ds(ds, cells: Sequence[Cell]) -> dict[int, float]:
    """Medelvärde (mm) av giltiga pixlar inom varje cell, från ett öppet dataset. En enda läsning."""
    nodata = ds.nodata if ds.nodata is not None else -9999.0
    left, bottom, right, top = _bounds(cells)
    win = from_bounds(left, bottom, right, top, transform=ds.transform).round_offsets().round_lengths()
    arr = ds.read(1, window=win, boundless=True, fill_value=nodata).astype("float64")
    inv = ~ds.window_transform(win)
    out: dict[int, float] = {}
    for cell in cells:
        l, b, r, t = cell.bounds
        c0, r0 = inv * (l, t)
        c1, r1 = inv * (r, b)
        c0, r0, c1, r1 = (max(0, int(round(x))) for x in (c0, r0, c1, r1))
        sub = arr[r0:r1, c0:c1]
        mask = (sub > NODATA_FLOOR) & (sub != nodata)
        if mask.any():
            out[cell.id] = float(np.round(sub[mask].mean(), 2))
    return out


def cell_means(tif_bytes: bytes, cells: Sequence[Cell]) -> dict[int, float]:
    with MemoryFile(io.BytesIO(tif_bytes)) as mem, mem.open() as ds:
        return cell_means_ds(ds, cells)


def cell_means_url(url: str, cells: Sequence[Cell]) -> dict[int, float]:
    if not exists(url):
        raise NotAvailable(url)
    with rasterio.Env(**GDAL_ENV), rasterio.open(f"/vsicurl/{url}") as ds:
        return cell_means_ds(ds, cells)


def daily_rows(day: date, cells: Sequence[Cell]) -> list[dict]:
    """Försök först slutlig data, sedan preliminär. Kastar NotAvailable om ingen finns."""
    for template in (config.CHIRPS_DAILY_URL, config.CHIRPS_PRELIM_DAILY_URL):
        url = template.format(year=day.year, month=day.month, day=day.day)
        try:
            means = cell_means_url(url, cells)
        except NotAvailable:
            continue
        return [{"cell_id": cid, "day": day.isoformat(), "mm": mm, "source": "chirps"} for cid, mm in means.items()]
    raise NotAvailable(day.isoformat())


def monthly_rows(year: int, month: int, cells: Sequence[Cell]) -> list[dict]:
    url = config.CHIRPS_MONTHLY_URL.format(year=year, month=month)
    means = cell_means_url(url, cells)
    first = date(year, month, 1).isoformat()
    return [{"cell_id": cid, "month": first, "mm": mm, "source": "chirps"} for cid, mm in means.items()]
