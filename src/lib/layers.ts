import type { ColorStop } from "./variables";
import { sampleGrid, windSpeedDir, type Step } from "./weather";

export type BaseLayer = {
  key: string;
  label: string;
  short: string;
  unit: string;
  stops: ColorStop[];
  /** Värde i en punkt, eller null om det inte finns. */
  value: (s: Step, lon: number, lat: number) => number | null;
  hint: string;
};

const g = (s: Step, k: string, lon: number, lat: number) => (s[k] ? sampleGrid(s[k], lon, lat) : null);

export const BASE_LAYERS: BaseLayer[] = [
  {
    key: "temp",
    label: "Temperatur",
    short: "Temp",
    unit: "°C",
    hint: "Lufttemperatur 2 m över marken.",
    stops: [
      [-40, "#4c1d95"],
      [-20, "#2563eb"],
      [0, "#a5f3fc"],
      [10, "#86efac"],
      [20, "#fde047"],
      [30, "#f97316"],
      [40, "#b91c1c"],
      [50, "#4c0519"],
    ],
    value: (s, lon, lat) => g(s, "t2m", lon, lat),
  },
  {
    key: "wind",
    label: "Vindstyrka",
    short: "Vind",
    unit: "m/s",
    hint: "Vindhastighet 10 m över marken.",
    stops: [
      [0, "#1e3a8a"],
      [4, "#0ea5e9"],
      [8, "#22c55e"],
      [12, "#eab308"],
      [18, "#ef4444"],
      [25, "#a21caf"],
    ],
    value: (s, lon, lat) => {
      const u = g(s, "u10", lon, lat);
      const v = g(s, "v10", lon, lat);
      return u == null || v == null ? null : Math.hypot(u, v);
    },
  },
  {
    key: "humidity",
    label: "Luftfuktighet",
    short: "Fukt",
    unit: "%",
    hint: "Relativ fuktighet 2 m över marken.",
    stops: [
      [0, "#92400e"],
      [30, "#fcd34d"],
      [60, "#a7f3d0"],
      [80, "#38bdf8"],
      [100, "#1e3a8a"],
    ],
    value: (s, lon, lat) => g(s, "rh2m", lon, lat),
  },
  {
    key: "pressure",
    label: "Lufttryck",
    short: "Tryck",
    unit: "hPa",
    hint: "Lufttryck vid havsytan. Lågtryck (blått) ger ofta moln och regn.",
    stops: [
      [970, "#312e81"],
      [995, "#3b82f6"],
      [1013, "#f1f5f9"],
      [1025, "#f59e0b"],
      [1040, "#b91c1c"],
    ],
    value: (s, lon, lat) => g(s, "mslp", lon, lat),
  },
  {
    key: "cape",
    label: "Åskenergi (CAPE)",
    short: "CAPE",
    unit: "J/kg",
    hint: "Energi för uppåtgående luft. Högt = risk för skurar och åska.",
    stops: [
      [0, "#0f172a"],
      [250, "#1d4ed8"],
      [1000, "#22c55e"],
      [2000, "#eab308"],
      [3500, "#dc2626"],
      [5000, "#f0abfc"],
    ],
    value: (s, lon, lat) => g(s, "cape", lon, lat),
  },
];

export const PRECIP_STOPS: ColorStop[] = [
  [0.1, "#a5f3fc"],
  [0.5, "#38bdf8"],
  [2, "#22c55e"],
  [5, "#eab308"],
  [10, "#f97316"],
  [20, "#dc2626"],
  [30, "#a21caf"],
];

export const WIND_LEVELS = [
  { key: "10", label: "Vid marken (10 m)", u: "u10", v: "v10", speedScale: 1 },
  { key: "850", label: "1,5 km höjd (850 hPa)", u: "u850", v: "v850", speedScale: 0.8 },
  { key: "250", label: "Jetströmmen (250 hPa)", u: "u250", v: "v250", speedScale: 0.35 },
] as const;

const DIRS = ["nord", "nordost", "ost", "sydost", "syd", "sydväst", "väst", "nordväst"];

/** Kort beskrivning på vanlig svenska av vädret i en punkt. */
export function describe(s: Step, lon: number, lat: number): { headline: string; rows: [string, string][] } {
  const t = g(s, "t2m", lon, lat);
  const u = g(s, "u10", lon, lat) ?? 0;
  const v = g(s, "v10", lon, lat) ?? 0;
  const { speed, dir } = windSpeedDir(u, v);
  const cloud = g(s, "tcc", lon, lat) ?? 0;
  const rain = g(s, "prate", lon, lat) ?? 0;
  const rh = g(s, "rh2m", lon, lat);
  const p = g(s, "mslp", lon, lat);
  const cape = g(s, "cape", lon, lat) ?? 0;

  const sky = cloud < 15 ? "Klart" : cloud < 45 ? "Lätt molnigt" : cloud < 80 ? "Växlande molnighet" : "Mulet";
  const precip =
    rain < 0.1 ? "" : rain < 1 ? ", lätt regn" : rain < 4 ? ", regn" : rain < 10 ? ", kraftigt regn" : ", skyfall";
  const storm = cape > 1500 && rain > 0.5 ? ", risk för åska" : "";
  const windTxt = speed < 1 ? "nästan vindstilla" : `vind ${speed.toFixed(0)} m/s från ${DIRS.at(Math.round(dir / 45) % 8)}`;
  const headline = `${sky}${precip}${storm}. ${t != null ? `${t.toFixed(0)} °C, ` : ""}${windTxt}.`;

  return {
    headline,
    rows: [
      ["Temperatur", t != null ? `${t.toFixed(1)} °C` : "–"],
      ["Vind", `${speed.toFixed(1)} m/s från ${DIRS.at(Math.round(dir / 45) % 8)}`],
      ["Moln", `${cloud.toFixed(0)} %`],
      ["Nederbörd", `${rain.toFixed(1)} mm/h`],
      ["Luftfuktighet", rh != null ? `${rh.toFixed(0)} %` : "–"],
      ["Lufttryck", p != null ? `${p.toFixed(0)} hPa` : "–"],
      ["Åskenergi (CAPE)", `${cape.toFixed(0)} J/kg`],
    ],
  };
}
