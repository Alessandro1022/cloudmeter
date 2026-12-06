"""Regelbaserad seedbarhetspoäng (0–100) för hygroskopisk seedning av konvektiva moln.

Poängen är ett beslutsstöd, inte en garanti. Viktning och gränser är startvärden som ska
kalibreras mot utfallet (seedade och slumpade kontrolltillfällen) efter en till två säsonger.
"""
from __future__ import annotations

import random
from datetime import datetime
from typing import Iterable, Sequence

# Regnsäsonger i Somalia: Gu (apr–jun) och Deyr (okt–dec).
GU_MONTHS = {4, 5, 6}
DEYR_MONTHS = {10, 11, 12}


def _ramp(value: float | None, zero: float, one: float) -> float:
    """Linjär 0→1 mellan zero och one (fungerar åt båda håll). None ger 0."""
    if value is None:
        return 0.0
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


def score_row(row: dict) -> tuple[int, list[str]]:
    """Beräknar poäng och svenska förklaringar för en prognosrad."""
    valid = datetime.fromisoformat(str(row["valid_time"]).replace("Z", "+00:00"))
    season, season_txt = season_factor(valid.month)

    rh = None
    if row.get("rh_850") is not None and row.get("rh_700") is not None:
        rh = (row["rh_850"] + row["rh_700"]) / 2
    humidity = _ramp(rh, 40, 75)
    convection = _ramp(row.get("cape"), 100, 1000)
    cloud_amount = max(row.get("cloud_cover_low") or 0, row.get("cloud_cover_mid") or 0)
    cloud = _ramp(cloud_amount, 10, 50)
    # Svag vind håller seedingmaterialet kvar i molnet. Etiopisk modellstudie: bäst under ~1,5 m/s.
    wind = _ramp(row.get("wind_850"), 12, 3)

    base = 0.30 * humidity + 0.30 * convection + 0.20 * cloud + 0.20 * wind
    score = 100 * season * base

    reasons: list[str] = [season_txt]
    if cloud_amount < 20:
        score = min(score, 10)
        reasons.append(f"För lite moln ({cloud_amount:.0f} %) – inget att seeda")
    else:
        reasons.append(f"Molnighet låg/mellan {cloud_amount:.0f} %")
    if rh is not None:
        reasons.append(f"Luftfuktighet 850–700 hPa {rh:.0f} %")
    if row.get("cape") is not None:
        reasons.append(f"Konvektiv energi (CAPE) {row['cape']:.0f} J/kg")
    if row.get("wind_850") is not None:
        w = row["wind_850"]
        reasons.append(f"Vind 850 hPa {w:.1f} m/s" + (" – stark, t.ex. Somali-jeten" if w >= 10 else ""))
    precip = row.get("precip_mm") or 0
    if precip >= 5:
        score *= 0.5
        reasons.append(f"Regnar redan kraftigt ({precip:.1f} mm/h) – liten nytta av seedning")

    return int(round(max(0, min(100, score)))), reasons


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
