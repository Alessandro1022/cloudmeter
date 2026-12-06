"""Hämtar CHIRPS-regndata (GeoTIFF) och räknar medelvärde per rutnätscell."""
from __future__ import annotations

import gzip
import io
from datetime import date
from typing import Sequence

import numpy as np
import requests
from rasterio.io import MemoryFile
from rasterio.windows import from_bounds

from . import config
from .config import Cell

NODATA_FLOOR = -1.0  # CHIRPS använder -9999 som nodata


class NotAvailable(Exception):
    """Filen finns inte (än) hos CHC."""


def download_tif(url: str, timeout: int = 120) -> bytes:
    resp = requests.get(url, timeout=timeout)
    if resp.status_code == 404:
        raise NotAvailable(url)
    resp.raise_for_status()
    data = resp.content
    if url.endswith(".gz"):
        data = gzip.decompress(data)
    return data


def cell_means(tif_bytes: bytes, cells: Sequence[Cell]) -> dict[int, float]:
    """Medelvärde (mm) av giltiga pixlar inom varje cell. Celler utan giltiga pixlar hoppas över."""
    out: dict[int, float] = {}
    with MemoryFile(io.BytesIO(tif_bytes)) as mem, mem.open() as ds:
        nodata = ds.nodata
        for cell in cells:
            left, bottom, right, top = cell.bounds
            window = from_bounds(left, bottom, right, top, transform=ds.transform)
            window = window.round_offsets().round_lengths()
            arr = ds.read(1, window=window, boundless=True, fill_value=nodata if nodata is not None else -9999)
            arr = arr.astype("float64")
            mask = arr > NODATA_FLOOR
            if nodata is not None:
                mask &= arr != nodata
            if mask.any():
                out[cell.id] = float(np.round(arr[mask].mean(), 2))
    return out


def daily_rows(day: date, cells: Sequence[Cell]) -> list[dict]:
    """Försök först slutlig data, sedan preliminär. Kastar NotAvailable om ingen finns."""
    urls = [
        (config.CHIRPS_DAILY_URL.format(year=day.year, month=day.month, day=day.day), "chirps"),
        (config.CHIRPS_PRELIM_DAILY_URL.format(year=day.year, month=day.month, day=day.day), "chirps"),
    ]
    last_err: Exception | None = None
    for url, source in urls:
        try:
            means = cell_means(download_tif(url), cells)
            return [{"cell_id": cid, "day": day.isoformat(), "mm": mm, "source": source} for cid, mm in means.items()]
        except NotAvailable as err:
            last_err = err
    raise NotAvailable(str(last_err))


def monthly_rows(year: int, month: int, cells: Sequence[Cell]) -> list[dict]:
    url = config.CHIRPS_MONTHLY_URL.format(year=year, month=month)
    means = cell_means(download_tif(url), cells)
    first = date(year, month, 1).isoformat()
    return [{"cell_id": cid, "month": first, "mm": mm, "source": "chirps"} for cid, mm in means.items()]
