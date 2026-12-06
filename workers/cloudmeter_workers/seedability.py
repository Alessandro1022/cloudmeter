"""Seedbarhetspoäng (0–100) för hygroskopisk seedning av konvektiva moln med varm molnbas.

Poängen är ett beslutsstöd, inte en garanti. Vikter och gränser är startvärden som ska
kalibreras mot utfallet (seedade och slumpade kontrolltillfällen) efter en till två säsonger.

Faktorer (vikt):
  fukt 850–700 hPa (0,15), CAPE (0,15), lifted index (0,05), CIN (0,05),
  molnmängd låg/mellan (0,15), molnbasens temperatur (0,10), varmt molndjup (0,10),
  styrvind 850–500 hPa (0,15), vindskjuvning 850–500 hPa (0,10).
"""
from __future__ import annotations

import random
from datetime import datetime
from typing import Iterable, Sequence

GU_MONTHS = {4, 5, 6}
DEYR_MONTHS = {10, 11, 12}

WEIGHTS = {
    "humidity": 0.15,
    "cape": 0.15,
    "lifted_index": 0.05,
    "cin": 0.05,
    "cloud": 0.15,
    "base_temp": 0.10,
    "warm_depth": 0.10,
    "steering": 0.15,
    "shear": 0.10,
}


def _ramp(value: float | None, zero: float, one: float, missing: float = 0.0) -> float:
    """Linjär 0→1 mellan zero och one (fungerar åt båda håll). Saknat värde ger `missing`."""
    if value is None:
        return missing
    if zero == one:
        return 1.0 if value >= one else 0.0
    t = (value - zero) / (one - zero)
    return max(0.0, min(1.0, t))


def season_factor(month: int) -> tuple[float, str]:
    if month in GU_MONTHS:
        return 1.0, "Gu-säsong"
    if month in DEYR_MONTHS:
        return 1.0, "Deyr-säsong"
    return 0.3, "Utanför regnsäsong (Gu/Deyr)"


def _get(v: dict, *keys: str) -> float | None:
    for k in keys:
        x = v.get(k)
        if isinstance(x, (int, float)):
            return float(x)
    return None


def score_vars(v: dict, valid_time: str) -> tuple[int, list[str], dict]:
    """Returnerar poäng, svenska förklaringar och delpoäng per faktor."""
    valid = datetime.fromisoformat(str(valid_time).replace("Z", "+00:00"))
    season, season_txt = season_factor(valid.month)

    rh85, rh70 = _get(v, "relative_humidity_850hPa", "rh_850"), _get(v, "relative_humidity_700hPa", "rh_700")
    rh = (rh85 + rh70) / 2 if rh85 is not None and rh70 is not None else None
    cape = _get(v, "cape")
    li = _get(v, "lifted_index")
    cin = _get(v, "convective_inhibition")
    cloud_amount = max(_get(v, "cloud_cover_low") or 0, _get(v, "cloud_cover_mid") or 0)
    base_temp = _get(v, "d_cloud_base_temp")
    warm_depth = _get(v, "d_warm_cloud_depth_m")
    steering = _get(v, "d_steering_wind", "wind_speed_850hPa", "wind_850")
    shear = _get(v, "d_shear_850_500")
    precip = _get(v, "precipitation", "precip_mm") or 0

    parts = {
        "humidity": _ramp(rh, 40, 75),
        "cape": _ramp(cape, 100, 1000),
        "lifted_index": _ramp(li, 2, -4, missing=0.5),
        "cin": _ramp(abs(cin) if cin is not None else None, 150, 25, missing=0.5),
        "cloud": _ramp(cloud_amount, 10, 50),
        "base_temp": _ramp(base_temp, 0, 10, missing=0.5),
        "warm_depth": _ramp(warm_depth, 500, 2000, missing=0.5),
        "steering": _ramp(steering, 15, 4),
        "shear": _ramp(shear, 20, 8, missing=0.5),
    }
    score = 100 * season * sum(WEIGHTS[k] * parts[k] for k in WEIGHTS)

    reasons: list[str] = [season_txt]
    if cloud_amount < 20:
        score = min(score, 10)
        reasons.append(f"För lite moln ({cloud_amount:.0f} %) – inget att seeda")
    else:
        reasons.append(f"Molnighet låg/mellan {cloud_amount:.0f} %")
    if rh is not None:
        reasons.append(f"Luftfuktighet 850–700 hPa {rh:.0f} %")
    if cape is not None:
        reasons.append(f"CAPE {cape:.0f} J/kg" + (f", lifted index {li:.1f}" if li is not None else ""))
    if cin is not None and abs(cin) >= 100:
        reasons.append(f"Stark konvektiv hämning (CIN {abs(cin):.0f} J/kg)")
    if base_temp is not None:
        reasons.append(f"Molnbas ~{_get(v, 'd_cloud_base_m') or 0:.0f} m, {base_temp:.0f} °C" + (" – varm bas, bra för hygroskopisk seedning" if base_temp >= 8 else ""))
    if warm_depth is not None:
        reasons.append(f"Varmt molndjup (bas till nollgradersgräns) {warm_depth:.0f} m")
    if steering is not None:
        reasons.append(f"Styrvind 850–500 hPa {steering:.1f} m/s" + (" – stark, t.ex. Somali-jeten" if steering >= 10 else ""))
    if shear is not None and shear >= 15:
        reasons.append(f"Kraftig vindskjuvning {shear:.0f} m/s – molnen slits sönder")
    if precip >= 5:
        score *= 0.5
        reasons.append(f"Regnar redan kraftigt ({precip:.1f} mm/h) – liten nytta av seedning")

    return int(round(max(0, min(100, score)))), reasons, {k: round(p, 2) for k, p in parts.items()}


def score_row(row: dict) -> tuple[int, list[str]]:
    """Bakåtkompatibel: tar en rad med `vars` eller platta kolumner."""
    v = {**{k: x for k, x in row.items() if k != "vars"}, **(row.get("vars") or {})}
    score, reasons, _ = score_vars(v, row["valid_time"])
    return score, reasons


def score_rows(rows: Iterable[dict]) -> list[dict]:
    out = []
    for row in rows:
        score, reasons = score_row(row)
        out.append({"cell_id": row["cell_id"], "valid_time": row["valid_time"], "score": score, "reasons": reasons})
    return out


def propose_missions(
    scored: Sequence[dict],
    min_score: int,
    max_count: int,
    control_fraction: float,
    rng: random.Random | None = None,
) -> list[dict]:
    """Väljer bästa tillfället per cell och dag, och slumpar en andel till kontroll.

    Slumpningen sker innan någon människa ser förslaget, så att valet inte kan påverkas.
    """
    rng = rng or random.Random()
    best: dict[tuple[int, str], dict] = {}
    for s in scored:
        if s["score"] < min_score:
            continue
        key = (s["cell_id"], str(s["valid_time"])[:10])
        if key not in best or s["score"] > best[key]["score"]:
            best[key] = s
    chosen = sorted(best.values(), key=lambda s: s["score"], reverse=True)[:max_count]
    missions = []
    for s in chosen:
        is_control = rng.random() < control_fraction
        missions.append(
            {
                "cell_id": s["cell_id"],
                "planned_time": s["valid_time"],
                "score": s["score"],
                "reasons": s["reasons"],
                "status": "control_hold" if is_control else "proposed",
                "randomized_control": is_control,
            }
        )
    return missions
