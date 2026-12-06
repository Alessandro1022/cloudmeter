"""Inställningar för CloudMeter-workers. Allt kan överstyras med miljövariabler."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# CHIRPS v3 hos UCSB Climate Hazards Center (https://data.chc.ucsb.edu/products/CHIRPS/v3.0/).
# Dagligt: slutlig "sat" (IMERG-fördelad) släpps ~3 veckor efter månadens slut, preliminär efter några dagar.
CHIRPS_DAILY_URL = os.getenv(
    "CHIRPS_DAILY_URL",
    "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/final/sat/{year}/chirps-v3.0.sat.{year}.{month:02d}.{day:02d}.tif",
)
CHIRPS_PRELIM_DAILY_URL = os.getenv(
    "CHIRPS_PRELIM_DAILY_URL",
    "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/prelim/sat/{year}/chirps-v3.0.prelim.{year}.{month:02d}.{day:02d}.tif",
)
CHIRPS_MONTHLY_URL = os.getenv(
    "CHIRPS_MONTHLY_URL",
    "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/monthly/africa/tifs/chirps-v3.0.{year}.{month:02d}.tif",
)

OPEN_METEO_URL = os.getenv("OPEN_METEO_URL", "https://api.open-meteo.com/v1/gfs")
# Open-Meteo är gratis för icke-kommersiell användning. Vid kommersiell drift: sätt
# OPEN_METEO_URL till https://customer-api.open-meteo.com/v1/gfs och OPEN_METEO_API_KEY.
OPEN_METEO_API_KEY = os.getenv("OPEN_METEO_API_KEY", "")
OPEN_METEO_BATCH = int(os.getenv("OPEN_METEO_BATCH", "25"))
# Paus mellan batcher så att gratisgränsen (600 anrop/min, ~5 per plats med 47 variabler) inte slår i.
OPEN_METEO_PAUSE_S = float(os.getenv("OPEN_METEO_PAUSE_S", "20"))
FORECAST_DAYS = int(os.getenv("FORECAST_DAYS", "3"))

# Andel seedbara tillfällen som slumpas till kontroll (seedas inte, loggas).
CONTROL_FRACTION = float(os.getenv("CONTROL_FRACTION", "0.3"))
# Minsta poäng för att ett tillfälle ska föreslås som uppdrag.
MISSION_MIN_SCORE = int(os.getenv("MISSION_MIN_SCORE", "60"))
# Max antal nya förslag per körning.
MISSION_MAX_PER_RUN = int(os.getenv("MISSION_MAX_PER_RUN", "20"))


@dataclass(frozen=True)
class Cell:
    id: int
    lat: float
    lon: float
    size: float
    land_frac: float = 1.0

    @property
    def bounds(self) -> tuple[float, float, float, float]:
        h = self.size / 2
        return (self.lon - h, self.lat - h, self.lon + h, self.lat + h)


def load_grid() -> list[Cell]:
    raw = json.loads((DATA_DIR / "grid.json").read_text())
    size = float(raw["size_deg"])
    return [Cell(int(c["id"]), float(c["lat"]), float(c["lon"]), size, float(c.get("land_frac", 1))) for c in raw["cells"]]
