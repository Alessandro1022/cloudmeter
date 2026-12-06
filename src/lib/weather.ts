/** Global väderdata (GFS 1°) från Supabase Storage – se workers/cloudmeter_workers/global_gfs.py. */
import { SUPABASE_URL } from "./supabase/env";

export type VarMeta = { key: string; min: number; max: number; transform: "lin" | "sqrt"; unit: string };
export type Manifest = {
  run: string;
  source: string;
  folder: string;
  nx: number;
  ny: number;
  vars: VarMeta[];
  steps: { hour: number; time: string; file: string }[];
};

export type Grid = { nx: number; ny: number; data: Float32Array };
export type Step = Record<string, Grid>;

const BASE = () => `${SUPABASE_URL}/storage/v1/object/public/weather`;

export async function loadManifest(): Promise<Manifest | null> {
  try {
    const res = await fetch(`${BASE()}/gfs/latest.json`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as Manifest;
  } catch {
    return null;
  }
}

async function gunzip(buf: ArrayBuffer): Promise<Uint8Array> {
  const ds = new DecompressionStream("gzip");
  const stream = new Blob([buf]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const cache = new Map<string, Promise<Step>>();

export function loadStep(man: Manifest, file: string): Promise<Step> {
  const url = `${BASE()}/${man.folder}/${file}`;
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Kunde inte hämta ${file}`);
      const raw = await gunzip(await res.arrayBuffer());
      const size = man.nx * man.ny;
      const out: Step = {};
      man.vars.forEach((v, i) => {
        const data = new Float32Array(size);
        for (let k = 0; k < size; k++) {
          let t = raw[i * size + k] / 255;
          if (v.transform === "sqrt") t *= t;
          data[k] = v.min + t * (v.max - v.min);
        }
        out[v.key] = { nx: man.nx, ny: man.ny, data };
      });
      return out;
    })();
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return p;
}

/** Bilinjär interpolation; rutnätet går från 90°N och 180°V i 1°-steg, med omslag i longitud. */
export function sampleGrid(g: Grid, lon: number, lat: number): number {
  const x = ((((lon + 180) % 360) + 360) % 360) * (g.nx / 360);
  const y = Math.min(g.ny - 1.0001, Math.max(0, (90 - lat) * ((g.ny - 1) / 180)));
  const i = Math.floor(x);
  const j = Math.floor(y);
  const tx = x - i;
  const ty = y - j;
  const i1 = (i + 1) % g.nx;
  const d = g.data;
  const r0 = j * g.nx;
  const r1 = (j + 1) * g.nx;
  return (d[r0 + i] * (1 - tx) + d[r0 + i1] * tx) * (1 - ty) + (d[r1 + i] * (1 - tx) + d[r1 + i1] * tx) * ty;
}

export function windSpeedDir(u: number, v: number): { speed: number; dir: number } {
  return { speed: Math.hypot(u, v), dir: ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360 };
}

export const MERC_MAX_LAT = 85.0511;

/** Latitud för en rad i en Web Mercator-bild med höjden h. */
export function mercRowLat(y: number, h: number): number {
  const m = 1 - (2 * (y + 0.5)) / h;
  return (Math.atan(Math.sinh(Math.PI * m)) * 180) / Math.PI;
}
