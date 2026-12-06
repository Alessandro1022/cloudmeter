import io
import random

import numpy as np
import rasterio
from rasterio.transform import from_origin

from cloudmeter_workers import chirps, config, forecast, seedability
from cloudmeter_workers.config import Cell


def make_tif(value_fn, nodata=-9999.0) -> bytes:
    """Konstgjord CHIRPS-liknande raster: 0,05° över 40–52°Ö, -2–12°N."""
    res = 0.05
    width, height = int(12 / res), int(14 / res)
    transform = from_origin(40.0, 12.0, res, res)
    rows, cols = np.mgrid[0:height, 0:width]
    lon = 40.0 + (cols + 0.5) * res
    lat = 12.0 - (rows + 0.5) * res
    data = value_fn(lat, lon).astype("float32")
    buf = io.BytesIO()
    with rasterio.open(
        buf, "w", driver="GTiff", width=width, height=height, count=1, dtype="float32",
        crs="EPSG:4326", transform=transform, nodata=nodata,
    ) as ds:
        ds.write(data, 1)
    return buf.getvalue()


def test_grid_loads():
    cells = config.load_grid()
    assert len(cells) == 437
    assert all(-5 < c.lat < 18 and 33 < c.lon < 52 for c in cells)
    assert sum(c.land_frac >= 0.3 for c in cells) > 250


def test_cell_means_constant_and_nodata():
    tif = make_tif(lambda lat, lon: np.where(lon < 45, 10.0, -9999.0))
    cells = [Cell(1, 5.25, 43.25, 0.5), Cell(2, 5.25, 47.25, 0.5)]
    means = chirps.cell_means(tif, cells)
    assert means == {1: 10.0}  # cell 2 bara nodata → utelämnad


def test_cell_means_gradient():
    tif = make_tif(lambda lat, lon: lat * 2)
    means = chirps.cell_means(tif, [Cell(1, 5.25, 45.25, 0.5)])
    assert abs(means[1] - 10.5) < 0.01


def test_cell_means_url_missing(monkeypatch):
    class Resp:
        status_code = 404

    monkeypatch.setattr(chirps.requests, "request", lambda *a, **k: Resp())
    try:
        chirps.cell_means_url("https://x/missing.tif", [Cell(1, 5.25, 45.25, 0.5)])
        assert False
    except chirps.NotAvailable:
        pass


def test_request_retries_on_503(monkeypatch):
    codes = [503, 200]

    class Resp:
        def __init__(self, c):
            self.status_code = c

    monkeypatch.setattr(chirps.requests, "request", lambda *a, **k: Resp(codes.pop(0)))
    monkeypatch.setattr(chirps.time, "sleep", lambda s: None)
    assert chirps._request("HEAD", "https://x").status_code == 200


def test_parse_open_meteo():
    cells = [Cell(1, 2.0, 45.0, 0.5), Cell(2, 3.0, 46.0, 0.5)]
    hourly = {"time": ["2026-11-01T00:00", "2026-11-01T01:00"]}
    for name in forecast.ALL_VARS:
        hourly[name] = [1.0, 2.0]
    hourly["temperature_2m"] = [30.0, None]
    hourly["dew_point_2m"] = [22.0, 20.0]
    rows = forecast.parse_response([{"hourly": hourly}, {"hourly": hourly}], cells)
    assert len(rows) == 4
    assert rows[0]["valid_time"] == "2026-11-01T00:00:00Z"
    assert rows[1]["cape"] == 2.0 and rows[1]["wind_850"] == 2.0
    assert rows[0]["vars"]["d_cloud_base_m"] == 1000
    assert "temperature_2m" not in rows[1]["vars"]  # None utelämnas


def test_derive_wind_and_indices():
    v = {
        "wind_speed_850hPa": 10, "wind_direction_850hPa": 180,
        "wind_speed_700hPa": 10, "wind_direction_700hPa": 180,
        "wind_speed_500hPa": 10, "wind_direction_500hPa": 0,
        "temperature_850hPa": 20, "temperature_700hPa": 8, "temperature_500hPa": -6,
        "dew_point_850hPa": 16, "dew_point_700hPa": 4,
        "geopotential_height_850hPa": 1500, "geopotential_height_500hPa": 5850,
        "temperature_2m": 28, "dew_point_2m": 20, "freezing_level_height": 4800,
    }
    d = forecast.derive(v)
    assert d["d_shear_850_500"] == 20.0  # motsatta riktningar
    assert abs(d["d_steering_wind"] - 3.3) < 0.1 and d["d_steering_dir"] == 180
    assert d["d_k_index"] == (20 + 6) + 16 - (8 - 4)
    assert d["d_total_totals"] == 20 + 16 + 12
    assert d["d_warm_cloud_depth_m"] == 3800
    assert d["d_lapse_rate_850_500"] == 5.98  # 26 °C / 4,35 km


def test_fetch_drops_unknown_variable(monkeypatch):
    cells = [Cell(1, 2.0, 45.0, 0.5)]
    calls = []

    class Resp:
        def __init__(self, status, text="", payload=None):
            self.status_code, self.text, self._p = status, text, payload

        def raise_for_status(self):
            if self.status_code >= 400:
                raise RuntimeError(self.status_code)

        def json(self):
            return self._p

    def fake_get(url, params, timeout):
        hourly = params["hourly"].split(",")
        calls.append(hourly)
        if "visibility" in hourly:
            return Resp(400, '{"reason":"Cannot initialize SurfaceVariable from invalid String value visibility."}')
        return Resp(200, payload={"hourly": {"time": ["2026-11-01T00:00"], "cape": [5.0]}})

    monkeypatch.setattr(forecast.requests, "get", fake_get)
    rows, dropped = forecast.fetch_batch(cells, ["cape", "visibility"])
    assert dropped == ["visibility"] and len(calls) == 2 and rows[0]["vars"]["cape"] == 5.0


GOOD = {
    "cell_id": 1, "valid_time": "2026-11-10T12:00:00Z",
    "vars": {
        "relative_humidity_850hPa": 80, "relative_humidity_700hPa": 75, "cape": 1200, "lifted_index": -4,
        "convective_inhibition": -10, "cloud_cover_low": 60, "cloud_cover_mid": 40, "d_steering_wind": 3,
        "d_shear_850_500": 5, "d_cloud_base_temp": 15, "d_cloud_base_m": 900, "d_warm_cloud_depth_m": 3500,
        "precipitation": 0.5,
    },
}


def test_score_good_conditions_high():
    score, reasons = seedability.score_row(GOOD)
    assert score >= 90
    assert "Deyr-säsong" in reasons


def test_score_no_clouds_capped():
    score, _ = seedability.score_row({**GOOD, "vars": {**GOOD["vars"], "cloud_cover_low": 5, "cloud_cover_mid": 5}})
    assert score <= 10


def test_score_dry_season_and_jet_low():
    score, reasons = seedability.score_row(
        {**GOOD, "valid_time": "2026-07-10T12:00:00Z", "vars": {**GOOD["vars"], "d_steering_wind": 15}}
    )
    assert score < 30
    assert any("Somali-jeten" in r for r in reasons)


def test_propose_one_per_cell_day_and_randomizes():
    scored = [
        {"cell_id": 1, "valid_time": "2026-11-10T10:00:00Z", "score": 70, "reasons": []},
        {"cell_id": 1, "valid_time": "2026-11-10T14:00:00Z", "score": 80, "reasons": []},
        {"cell_id": 2, "valid_time": "2026-11-10T14:00:00Z", "score": 50, "reasons": []},
    ] + [{"cell_id": 100 + i, "valid_time": "2026-11-11T12:00:00Z", "score": 65, "reasons": []} for i in range(200)]
    missions = seedability.propose_missions(scored, 60, 500, 0.3, random.Random(1))
    cell1 = [m for m in missions if m["cell_id"] == 1]
    assert len(cell1) == 1 and cell1[0]["score"] == 80
    assert all(m["cell_id"] != 2 for m in missions)
    share = sum(m["randomized_control"] for m in missions) / len(missions)
    assert 0.2 < share < 0.4
    assert all((m["status"] == "control_hold") == m["randomized_control"] for m in missions)


def test_score_legacy_flat_row_still_works():
    row = {"cell_id": 1, "valid_time": "2026-11-10T12:00:00Z", "rh_850": 80, "rh_700": 75, "cape": 1200,
           "cloud_cover_low": 60, "cloud_cover_mid": 40, "wind_850": 3, "precip_mm": 0.5}
    score, _ = seedability.score_row(row)
    assert score >= 70


def test_backoff_on_429(monkeypatch):
    seq = []

    class Resp:
        def __init__(self, code):
            self.status_code, self.headers = code, {"Retry-After": "0"}

    responses = [Resp(429), Resp(200)]
    monkeypatch.setattr(forecast.requests, "get", lambda url, params, timeout: seq.append(1) or responses.pop(0))
    monkeypatch.setattr(forecast.time, "sleep", lambda s: None)
    assert forecast._get_with_backoff({}).status_code == 200 and len(seq) == 2


def test_global_pack_roundtrip():
    import gzip

    import numpy as np

    from cloudmeter_workers import global_gfs as gg

    class Msg:
        def __init__(self, short, tol, level, values):
            self.shortName, self.typeOfLevel, self.level, self.values = short, tol, level, values

    lat = np.linspace(90, -90, gg.NY)[:, None] * np.ones((1, gg.NX))
    lon0 = np.arange(gg.NX)[None, :] * np.ones((gg.NY, 1))  # 0..359 (GFS-ordning)
    msgs = [
        Msg("2t", "heightAboveGround", 2, 273.15 + lat / 3),
        Msg("10u", "heightAboveGround", 10, np.where(lon0 == 0, 20.0, -5.0)),
        Msg("prate", "surface", 0, np.full((gg.NY, gg.NX), 2.0 / 3600)),
        Msg("prmsl", "meanSea", 0, np.full((gg.NY, gg.NX), 101300.0)),
    ]
    payload, missing = gg.pack_step(msgs)
    raw = gzip.decompress(payload)
    assert len(raw) == len(gg.VARS) * gg.NX * gg.NY
    assert "tcc" in missing and "t2m" not in missing
    size = gg.NX * gg.NY
    idx = {v.key: i for i, v in enumerate(gg.VARS)}
    t2m = gg.decode(raw[idx["t2m"] * size : (idx["t2m"] + 1) * size], gg.VARS[idx["t2m"]])
    assert abs(t2m[0, 0] - 30) < 0.5 and abs(t2m[90, 0]) < 0.5
    u10 = gg.decode(raw[idx["u10"] * size : (idx["u10"] + 1) * size], gg.VARS[idx["u10"]])
    assert abs(u10[45, 180] - 20) < 0.4  # GFS-kolumn 0 (0°) hamnar i kolumn 180
    pr = gg.decode(raw[idx["prate"] * size : (idx["prate"] + 1) * size], gg.VARS[idx["prate"]])
    assert abs(pr[10, 10] - 2.0) < 0.15
    mslp = gg.decode(raw[idx["mslp"] * size : (idx["mslp"] + 1) * size], gg.VARS[idx["mslp"]])
    assert abs(mslp[0, 0] - 1013) < 0.5
