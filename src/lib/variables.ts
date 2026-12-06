export type ColorStop = [number, string];

export type VarDef = {
  key: string;
  label: string;
  unit: string;
  group: string;
  stops: ColorStop[];
  digits?: number;
  /** Kort förklaring av varför variabeln spelar roll för seedning. */
  hint?: string;
};

const BLUES: (a: number, b: number, c: number, d: number, e: number) => ColorStop[] = (a, b, c, d, e) => [
  [a, "#f8fafc"],
  [b, "#bae6fd"],
  [c, "#38bdf8"],
  [d, "#0369a1"],
  [e, "#082f49"],
];
const GREENS = (a: number, b: number, c: number, d: number, e: number): ColorStop[] => [
  [a, "#fefce8"],
  [b, "#d9f99d"],
  [c, "#4ade80"],
  [d, "#15803d"],
  [e, "#14532d"],
];
const HEAT = (a: number, b: number, c: number, d: number, e: number): ColorStop[] => [
  [a, "#1e3a8a"],
  [b, "#60a5fa"],
  [c, "#fef9c3"],
  [d, "#f97316"],
  [e, "#7f1d1d"],
];
const WIND = (a: number, b: number, c: number, d: number, e: number): ColorStop[] => [
  [a, "#f0fdf4"],
  [b, "#a7f3d0"],
  [c, "#facc15"],
  [d, "#f97316"],
  [e, "#9f1239"],
];
const GREYS = (a: number, b: number, c: number): ColorStop[] => [
  [a, "#f8fafc"],
  [b, "#94a3b8"],
  [c, "#1e293b"],
];
const DIVERGE = (lo: number, mid: number, hi: number): ColorStop[] => [
  [lo, "#b91c1c"],
  [mid, "#f8fafc"],
  [hi, "#1d4ed8"],
];

export const SCORE_VAR: VarDef = {
  key: "score",
  label: "Seedbarhet",
  unit: "poäng",
  group: "Seedning",
  stops: BLUES(0, 30, 60, 80, 100),
  digits: 0,
  hint: "Sammanvägd poäng för hygroskopisk seedning av konvektiva moln.",
};

export const RAIN30_VAR: VarDef = {
  key: "rain30",
  label: "Regn senaste 30 dagar (CHIRPS)",
  unit: "mm",
  group: "Nederbörd",
  stops: GREENS(0, 10, 50, 150, 300),
  digits: 0,
};

export const VARIABLES: VarDef[] = [
  SCORE_VAR,
  // Vind
  { key: "d_steering_wind", label: "Styrvind 850–500 hPa", unit: "m/s", group: "Vind", stops: WIND(0, 4, 8, 12, 20), digits: 1, hint: "Svag styrvind håller molnen kvar över målområdet." },
  { key: "d_shear_850_500", label: "Vindskjuvning 850–500 hPa", unit: "m/s", group: "Vind", stops: WIND(0, 5, 10, 15, 25), digits: 1, hint: "Kraftig skjuvning sliter isär växande moln." },
  { key: "wind_speed_10m", label: "Vind 10 m", unit: "m/s", group: "Vind", stops: WIND(0, 3, 6, 10, 16), digits: 1 },
  { key: "wind_gusts_10m", label: "Byvind 10 m", unit: "m/s", group: "Vind", stops: WIND(0, 5, 10, 15, 25), digits: 1, hint: "Viktigt för drönarflygning." },
  { key: "wind_speed_925hPa", label: "Vind 925 hPa", unit: "m/s", group: "Vind", stops: WIND(0, 4, 8, 12, 20), digits: 1, hint: "Nivån där Somali-jeten ligger." },
  { key: "wind_speed_850hPa", label: "Vind 850 hPa", unit: "m/s", group: "Vind", stops: WIND(0, 4, 8, 12, 20), digits: 1 },
  { key: "wind_speed_700hPa", label: "Vind 700 hPa", unit: "m/s", group: "Vind", stops: WIND(0, 4, 8, 12, 20), digits: 1 },
  { key: "wind_speed_500hPa", label: "Vind 500 hPa", unit: "m/s", group: "Vind", stops: WIND(0, 5, 10, 15, 25), digits: 1 },
  // Temperatur
  { key: "temperature_2m", label: "Temperatur 2 m", unit: "°C", group: "Temperatur", stops: HEAT(15, 22, 27, 32, 40), digits: 1 },
  { key: "temperature_925hPa", label: "Temperatur 925 hPa", unit: "°C", group: "Temperatur", stops: HEAT(10, 18, 22, 26, 32), digits: 1 },
  { key: "temperature_850hPa", label: "Temperatur 850 hPa", unit: "°C", group: "Temperatur", stops: HEAT(5, 14, 18, 22, 28), digits: 1 },
  { key: "temperature_700hPa", label: "Temperatur 700 hPa", unit: "°C", group: "Temperatur", stops: HEAT(-5, 4, 8, 12, 16), digits: 1 },
  { key: "temperature_500hPa", label: "Temperatur 500 hPa", unit: "°C", group: "Temperatur", stops: HEAT(-15, -10, -6, -3, 0), digits: 1 },
  { key: "freezing_level_height", label: "Nollgradersgräns", unit: "m", group: "Temperatur", stops: BLUES(3500, 4200, 4700, 5100, 5600), digits: 0 },
  { key: "d_lapse_rate_850_500", label: "Temperaturavtagande 850–500 hPa", unit: "°C/km", group: "Temperatur", stops: HEAT(4, 5, 6, 7, 8), digits: 2, hint: "Brant avtagande = instabil luft." },
  // Fukt
  { key: "d_rh_mean_850_500", label: "Medelfukt 850–500 hPa", unit: "%", group: "Fukt", stops: BLUES(20, 40, 60, 75, 95), digits: 0 },
  { key: "relative_humidity_2m", label: "Relativ fuktighet 2 m", unit: "%", group: "Fukt", stops: BLUES(20, 40, 60, 75, 95), digits: 0 },
  { key: "relative_humidity_925hPa", label: "Relativ fuktighet 925 hPa", unit: "%", group: "Fukt", stops: BLUES(20, 40, 60, 75, 95), digits: 0 },
  { key: "relative_humidity_850hPa", label: "Relativ fuktighet 850 hPa", unit: "%", group: "Fukt", stops: BLUES(20, 40, 60, 75, 95), digits: 0 },
  { key: "relative_humidity_700hPa", label: "Relativ fuktighet 700 hPa", unit: "%", group: "Fukt", stops: BLUES(20, 40, 60, 75, 95), digits: 0 },
  { key: "relative_humidity_500hPa", label: "Relativ fuktighet 500 hPa", unit: "%", group: "Fukt", stops: BLUES(10, 30, 50, 70, 90), digits: 0 },
  { key: "dew_point_2m", label: "Daggpunkt 2 m", unit: "°C", group: "Fukt", stops: BLUES(0, 10, 16, 20, 25), digits: 1 },
  { key: "d_dewpoint_depression_2m", label: "Daggpunktsdifferens 2 m", unit: "°C", group: "Fukt", stops: GREYS(0, 10, 25), digits: 1, hint: "Liten differens = fuktig luft och låg molnbas." },
  { key: "total_column_integrated_water_vapour", label: "Vattenånga i luftpelaren", unit: "kg/m²", group: "Fukt", stops: BLUES(10, 25, 40, 50, 65), digits: 1, hint: "Hur mycket vatten som finns att hämta." },
  // Moln
  { key: "cloud_cover", label: "Molnighet totalt", unit: "%", group: "Moln", stops: GREYS(0, 50, 100), digits: 0 },
  { key: "cloud_cover_low", label: "Låga moln", unit: "%", group: "Moln", stops: GREYS(0, 50, 100), digits: 0 },
  { key: "cloud_cover_mid", label: "Medelhöga moln", unit: "%", group: "Moln", stops: GREYS(0, 50, 100), digits: 0 },
  { key: "cloud_cover_high", label: "Höga moln", unit: "%", group: "Moln", stops: GREYS(0, 50, 100), digits: 0 },
  { key: "cloud_cover_850hPa", label: "Moln 850 hPa", unit: "%", group: "Moln", stops: GREYS(0, 50, 100), digits: 0 },
  { key: "cloud_cover_700hPa", label: "Moln 700 hPa", unit: "%", group: "Moln", stops: GREYS(0, 50, 100), digits: 0 },
  { key: "d_cloud_base_m", label: "Molnbas (uppskattad)", unit: "m", group: "Moln", stops: BLUES(3000, 2000, 1200, 600, 200), digits: 0 },
  { key: "d_cloud_base_temp", label: "Molnbasens temperatur", unit: "°C", group: "Moln", stops: HEAT(-5, 0, 8, 15, 22), digits: 1, hint: "Varm bas (≥ 8 °C) passar hygroskopisk seedning." },
  { key: "d_warm_cloud_depth_m", label: "Varmt molndjup", unit: "m", group: "Moln", stops: BLUES(0, 1000, 2000, 3000, 4500), digits: 0, hint: "Avstånd från molnbas till nollgradersgränsen." },
  { key: "visibility", label: "Sikt", unit: "m", group: "Moln", stops: GREYS(24000, 10000, 1000), digits: 0 },
  // Instabilitet
  { key: "cape", label: "CAPE", unit: "J/kg", group: "Instabilitet", stops: WIND(0, 250, 750, 1500, 3000), digits: 0, hint: "Energi för uppåtgående rörelse i molnen." },
  { key: "lifted_index", label: "Lifted index", unit: "°C", group: "Instabilitet", stops: DIVERGE(-6, 0, 6), digits: 1, hint: "Negativt = instabilt." },
  { key: "convective_inhibition", label: "Konvektiv hämning (CIN)", unit: "J/kg", group: "Instabilitet", stops: GREYS(0, 100, 300), digits: 0 },
  { key: "d_k_index", label: "K-index", unit: "", group: "Instabilitet", stops: WIND(15, 20, 26, 31, 40), digits: 1, hint: "> 30 ger hög sannolikhet för skurar och åska." },
  { key: "d_total_totals", label: "Total totals", unit: "", group: "Instabilitet", stops: WIND(35, 40, 44, 48, 55), digits: 1 },
  { key: "boundary_layer_height", label: "Gränsskiktets höjd", unit: "m", group: "Instabilitet", stops: BLUES(200, 800, 1500, 2200, 3200), digits: 0 },
  { key: "vertical_velocity_700hPa", label: "Vertikal rörelse 700 hPa", unit: "m/s", group: "Instabilitet", stops: DIVERGE(-0.5, 0, 0.5), digits: 2 },
  // Nederbörd
  { key: "precipitation", label: "Nederbörd (prognos)", unit: "mm/h", group: "Nederbörd", stops: GREENS(0, 0.2, 1, 3, 10), digits: 1 },
  { key: "precipitation_probability", label: "Sannolikhet för nederbörd", unit: "%", group: "Nederbörd", stops: GREENS(0, 20, 50, 75, 100), digits: 0 },
  RAIN30_VAR,
  // Tryck
  { key: "surface_pressure", label: "Lufttryck vid marken", unit: "hPa", group: "Tryck", stops: BLUES(850, 900, 950, 990, 1015), digits: 0 },
];

export const VAR_BY_KEY: Record<string, VarDef> = Object.fromEntries(VARIABLES.map((v) => [v.key, v]));

export const GROUPS = Array.from(new Set(VARIABLES.map((v) => v.group)));

export const WIND_LEVELS = [
  { key: "10m", label: "10 m", speed: "wind_speed_10m", dir: "wind_direction_10m" },
  { key: "925", label: "925 hPa", speed: "wind_speed_925hPa", dir: "wind_direction_925hPa" },
  { key: "850", label: "850 hPa", speed: "wind_speed_850hPa", dir: "wind_direction_850hPa" },
  { key: "700", label: "700 hPa", speed: "wind_speed_700hPa", dir: "wind_direction_700hPa" },
  { key: "500", label: "500 hPa", speed: "wind_speed_500hPa", dir: "wind_direction_500hPa" },
  { key: "steer", label: "Styrvind", speed: "d_steering_wind", dir: "d_steering_dir" },
] as const;

export const PROFILE_LEVELS = [925, 850, 700, 500] as const;

export function fmt(value: unknown, def?: VarDef) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  const digits = def?.digits ?? 1;
  return `${value.toLocaleString("sv-SE", { maximumFractionDigits: digits, minimumFractionDigits: 0 })}${def?.unit ? ` ${def.unit}` : ""}`;
}

export function compass(deg: unknown) {
  if (typeof deg !== "number") return "";
  const names = ["N", "NNO", "NO", "ONO", "O", "OSO", "SO", "SSO", "S", "SSV", "SV", "VSV", "V", "VNV", "NV", "NNV"];
  return names.at(Math.round(deg / 22.5) % 16) ?? "";
}
