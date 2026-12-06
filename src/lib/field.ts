/**
 * Gör om cellvärden (0,5°-rutnät) till ett kontinuerligt fält som kan interpoleras var som helst,
 * för mjuka färgfält, animerade moln och vindpartiklar.
 */
import { GRID_CELLS, GRID_SIZE } from "./grid";
import type { ColorStop } from "./variables";

const LONS = GRID_CELLS.map((c) => c.lon);
const LATS = GRID_CELLS.map((c) => c.lat);
export const LON0 = Math.min(...LONS); // mittpunkt för första kolumnen
export const LAT0 = Math.min(...LATS);
export const NX = Math.round((Math.max(...LONS) - LON0) / GRID_SIZE) + 1;
export const NY = Math.round((Math.max(...LATS) - LAT0) / GRID_SIZE) + 1;

/** Fältets yttre kanter (grader), används som bildens hörn på kartan. */
export const BBOX = {
  west: LON0 - GRID_SIZE / 2,
  east: LON0 + (NX - 1) * GRID_SIZE + GRID_SIZE / 2,
  south: LAT0 - GRID_SIZE / 2,
  north: LAT0 + (NY - 1) * GRID_SIZE + GRID_SIZE / 2,
};

export type Field = { data: Float32Array; valid: boolean };

/** Bygger ett tätt fält och fyller hål (hav, saknade celler) med närmaste grannars medel. */
export function buildField(values: Record<number, number | null | undefined>): Field {
  const data = new Float32Array(NX * NY).fill(NaN);
  let any = false;
  for (const c of GRID_CELLS) {
    const v = values[c.id];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const i = Math.round((c.lon - LON0) / GRID_SIZE);
    const j = Math.round((c.lat - LAT0) / GRID_SIZE);
    data[j * NX + i] = v;
    any = true;
  }
  if (!any) return { data, valid: false };
  // Dilation: fyll tomma rutor stegvis från grannar tills allt är fyllt.
  for (let pass = 0; pass < NX + NY; pass++) {
    let changed = false;
    const copy = data.slice();
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        if (!Number.isNaN(copy[j * NX + i])) continue;
        let sum = 0;
        let n = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = i + di;
            const jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue;
            const v = copy[jj * NX + ii];
            if (!Number.isNaN(v)) {
              sum += v;
              n++;
            }
          }
        }
        if (n > 0) {
          data[j * NX + i] = sum / n;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return { data, valid: true };
}

/** Bilinjär interpolation i fältet. */
export function sample(f: Field, lon: number, lat: number): number {
  const x = Math.min(NX - 1, Math.max(0, (lon - LON0) / GRID_SIZE));
  const y = Math.min(NY - 1, Math.max(0, (lat - LAT0) / GRID_SIZE));
  const i = Math.min(NX - 2, Math.floor(x));
  const j = Math.min(NY - 2, Math.floor(y));
  const tx = x - i;
  const ty = y - j;
  const d = f.data;
  const a = d[j * NX + i];
  const b = d[j * NX + i + 1];
  const c = d[(j + 1) * NX + i];
  const e = d[(j + 1) * NX + i + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + e * tx) * ty;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Färgskala som funktion värde → [r,g,b]. Hanterar både stigande och fallande stopp. */
export function colorScale(stops: ColorStop[]) {
  const sorted = [...stops].sort((a, b) => a[0] - b[0]).map(([v, c]) => [v, hexToRgb(c)] as const);
  return (v: number): [number, number, number] => {
    if (v <= sorted[0][0]) return [...sorted[0][1]];
    const last = sorted.at(-1)!;
    if (v >= last[0]) return [...last[1]];
    for (let k = 0; k < sorted.length - 1; k++) {
      const [v0, c0] = sorted[k];
      const [v1, c1] = sorted[k + 1];
      if (v <= v1) {
        const t = (v - v0) / (v1 - v0 || 1);
        return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
      }
    }
    return [...last[1]];
  };
}

/** u/v (m/s) från hastighet och meteorologisk riktning (varifrån vinden blåser). */
export function windUV(speed: number, dirDeg: number): [number, number] {
  const r = (dirDeg * Math.PI) / 180;
  return [-speed * Math.sin(r), -speed * Math.cos(r)];
}

/** Sömlös brusstruktur (value noise, flera oktaver) för molnanimationen. */
export function makeNoise(size = 128, seed = 7): Float32Array {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let cell = 4; cell <= 32; cell *= 2) {
    const grid = new Float32Array(cell * cell).map(() => rand());
    const step = size / cell;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const gx = x / step;
        const gy = y / step;
        const x0 = Math.floor(gx) % cell;
        const y0 = Math.floor(gy) % cell;
        const x1 = (x0 + 1) % cell;
        const y1 = (y0 + 1) % cell;
        const tx = gx - Math.floor(gx);
        const ty = gy - Math.floor(gy);
        const sx = tx * tx * (3 - 2 * tx);
        const sy = ty * ty * (3 - 2 * ty);
        const v =
          (grid[y0 * cell + x0] * (1 - sx) + grid[y0 * cell + x1] * sx) * (1 - sy) +
          (grid[y1 * cell + x0] * (1 - sx) + grid[y1 * cell + x1] * sx) * sy;
        out[y * size + x] += v * amp;
      }
    }
    total += amp;
    amp *= 0.5;
  }
  for (let k = 0; k < out.length; k++) out[k] /= total;
  return out;
}
