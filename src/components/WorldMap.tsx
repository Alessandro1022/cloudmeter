"use client";

import * as maplibregl from "maplibre-gl";
import type { CanvasSource, MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { BBOX, buildField, colorScale, makeNoise, sample } from "@/lib/field";
import { PRECIP_STOPS, WIND_LEVELS, type BaseLayer } from "@/lib/layers";
import type { ColorStop } from "@/lib/variables";
import { MERC_MAX_LAT, mercRowLat, sampleGrid, type Step } from "@/lib/weather";

export type WorldLayers = {
  base: BaseLayer | null;
  baseOpacity: number;
  precip: boolean;
  clouds: boolean;
  wind: (typeof WIND_LEVELS)[number]["key"] | null;
  /** Seedbarhet över Afrikas horn (cell-id → poäng), eller null. */
  seed: Record<number, number> | null;
  seedStops: ColorStop[];
};

type Props = {
  step: Step | null;
  layers: WorldLayers;
  onClick?: (lon: number, lat: number) => void;
  marker?: [number, number] | null;
  className?: string;
};

const BASEMAP: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Väder: NOAA GFS',
    },
  },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#0b1220" } },
    {
      id: "osm",
      type: "raster",
      source: "osm",
      paint: { "raster-saturation": -1, "raster-brightness-max": 0.55, "raster-contrast": 0.1 },
    },
  ],
};

const WORLD: [[number, number], [number, number], [number, number], [number, number]] = [
  [-180, MERC_MAX_LAT],
  [180, MERC_MAX_LAT],
  [180, -MERC_MAX_LAT],
  [-180, -MERC_MAX_LAT],
];
const HORN: [[number, number], [number, number], [number, number], [number, number]] = [
  [BBOX.west, BBOX.north],
  [BBOX.east, BBOX.north],
  [BBOX.east, BBOX.south],
  [BBOX.west, BBOX.south],
];

const FIELD_W = 1024;
const FIELD_H = 1024;
const CLOUD_W = 512;
const CLOUD_H = 512;

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

const ROW_LAT = (h: number) => Float32Array.from({ length: h }, (_, y) => mercRowLat(y, h));
const COL_LON = (w: number) => Float32Array.from({ length: w }, (_, x) => -180 + ((x + 0.5) / w) * 360);

export default function WorldMap({ step, layers, onClick, marker, className }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const particleCanvas = useRef<HTMLCanvasElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [ready, setReady] = useState(false);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  const baseCanvas = useRef<HTMLCanvasElement | null>(null);
  const precipCanvas = useRef<HTMLCanvasElement | null>(null);
  const cloudCanvas = useRef<HTMLCanvasElement | null>(null);
  const seedCanvas = useRef<HTMLCanvasElement | null>(null);

  // Data som animationsloopen läser utan omrendering.
  const live = useRef<{
    step: Step | null;
    wind: (typeof WIND_LEVELS)[number] | null;
    cloudCover: Float32Array | null;
    cloudU: Float32Array | null;
    cloudV: Float32Array | null;
  }>({ step: null, wind: null, cloudCover: null, cloudU: null, cloudV: null });

  // Kartan
  useEffect(() => {
    if (!container.current || map.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: BASEMAP,
      center: [25, 15],
      zoom: 1.6,
      minZoom: 1,
      maxZoom: 9,
      renderWorldCopies: false,
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    baseCanvas.current = canvas(FIELD_W, FIELD_H);
    precipCanvas.current = canvas(FIELD_W, FIELD_H);
    cloudCanvas.current = canvas(CLOUD_W, CLOUD_H);
    seedCanvas.current = canvas(256, 256);
    m.on("load", () => {
      m.addSource("base", { type: "canvas", canvas: baseCanvas.current!, coordinates: WORLD, animate: true });
      m.addSource("seed", { type: "canvas", canvas: seedCanvas.current!, coordinates: HORN, animate: true });
      m.addSource("precip", { type: "canvas", canvas: precipCanvas.current!, coordinates: WORLD, animate: true });
      m.addSource("clouds", { type: "canvas", canvas: cloudCanvas.current!, coordinates: WORLD, animate: true });
      m.addSource("borders", { type: "geojson", data: "/world.geojson" });
      m.addSource("region", { type: "geojson", data: "/region.geojson" });
      const raster = { "raster-resampling": "linear" as const, "raster-fade-duration": 0 };
      m.addLayer({ id: "base", type: "raster", source: "base", paint: { ...raster, "raster-opacity": 0.6 } });
      m.addLayer({ id: "seed", type: "raster", source: "seed", paint: { ...raster, "raster-opacity": 0.85 } });
      m.addLayer({ id: "precip", type: "raster", source: "precip", paint: { ...raster, "raster-opacity": 0.9 } });
      m.addLayer({ id: "clouds", type: "raster", source: "clouds", paint: { ...raster, "raster-opacity": 0.9 } });
      m.addLayer({ id: "borders", type: "line", source: "borders", paint: { "line-color": "#e2e8f0", "line-width": 0.6, "line-opacity": 0.55 } });
      m.addLayer({
        id: "region",
        type: "line",
        source: "region",
        filter: ["==", ["get", "focus"], true],
        paint: { "line-color": "#f8fafc", "line-width": 1.1, "line-opacity": 0.7 },
      });
      m.on("click", (e: MapMouseEvent) => clickRef.current?.(e.lngLat.lng, e.lngLat.lat));
      setReady(true);
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      setReady(false);
    };
  }, []);

  // Markör för klickad punkt
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    markerRef.current?.remove();
    markerRef.current = marker ? new maplibregl.Marker({ color: "#f43f5e", scale: 0.7 }).setLngLat(marker).addTo(m) : null;
  }, [ready, marker]);

  // Bas-lager (färgfält över hela jorden)
  useEffect(() => {
    const c = baseCanvas.current;
    if (!c || !ready) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, FIELD_W, FIELD_H);
    map.current!.setPaintProperty("base", "raster-opacity", layers.baseOpacity);
    if (!step || !layers.base) return;
    const color = colorScale(layers.base.stops);
    const img = ctx.createImageData(FIELD_W, FIELD_H);
    const lats = ROW_LAT(FIELD_H);
    const lons = COL_LON(FIELD_W);
    const fn = layers.base.value;
    for (let y = 0; y < FIELD_H; y++) {
      for (let x = 0; x < FIELD_W; x++) {
        const v = fn(step, lons[x], lats[y]);
        const o = (y * FIELD_W + x) * 4;
        if (v == null) continue;
        const [r, g, b] = color(v);
        img.data[o] = r;
        img.data[o + 1] = g;
        img.data[o + 2] = b;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [ready, step, layers.base, layers.baseOpacity]);

  // Nederbörd (genomskinligt där det inte regnar)
  useEffect(() => {
    const c = precipCanvas.current;
    if (!c || !ready) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, FIELD_W, FIELD_H);
    if (!step || !layers.precip || !step.prate) return;
    const color = colorScale(PRECIP_STOPS);
    const img = ctx.createImageData(FIELD_W, FIELD_H);
    const lats = ROW_LAT(FIELD_H);
    const lons = COL_LON(FIELD_W);
    for (let y = 0; y < FIELD_H; y++) {
      for (let x = 0; x < FIELD_W; x++) {
        const v = sampleGrid(step.prate, lons[x], lats[y]);
        if (v < 0.05) continue;
        const [r, g, b] = color(v);
        const o = (y * FIELD_W + x) * 4;
        img.data[o] = r;
        img.data[o + 1] = g;
        img.data[o + 2] = b;
        img.data[o + 3] = Math.min(235, 60 + v * 220);
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [ready, step, layers.precip]);

  // Seedbarhet över Afrikas horn
  useEffect(() => {
    const c = seedCanvas.current;
    if (!c || !ready) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    if (!layers.seed) return;
    const field = buildField(layers.seed);
    if (!field.valid) return;
    const color = colorScale(layers.seedStops);
    const img = ctx.createImageData(c.width, c.height);
    for (let y = 0; y < c.height; y++) {
      const lat = BBOX.north - ((y + 0.5) / c.height) * (BBOX.north - BBOX.south);
      for (let x = 0; x < c.width; x++) {
        const lon = BBOX.west + ((x + 0.5) / c.width) * (BBOX.east - BBOX.west);
        const v = sample(field, lon, lat);
        const [r, g, b] = color(v);
        const o = (y * c.width + x) * 4;
        img.data[o] = r;
        img.data[o + 1] = g;
        img.data[o + 2] = b;
        img.data[o + 3] = Math.max(40, Math.min(255, v * 2.6));
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [ready, layers.seed, layers.seedStops]);

  // Förbered moln och vind för animationen
  useEffect(() => {
    live.current.step = step;
    live.current.wind = WIND_LEVELS.find((w) => w.key === layers.wind) ?? null;
    if (step && layers.clouds && step.tcc) {
      const lats = ROW_LAT(CLOUD_H);
      const lons = COL_LON(CLOUD_W);
      const cover = new Float32Array(CLOUD_W * CLOUD_H);
      const u = new Float32Array(CLOUD_W * CLOUD_H);
      const v = new Float32Array(CLOUD_W * CLOUD_H);
      for (let y = 0; y < CLOUD_H; y++) {
        for (let x = 0; x < CLOUD_W; x++) {
          const k = y * CLOUD_W + x;
          cover[k] = sampleGrid(step.tcc, lons[x], lats[y]) / 100;
          u[k] = step.u850 ? sampleGrid(step.u850, lons[x], lats[y]) : 0;
          v[k] = step.v850 ? sampleGrid(step.v850, lons[x], lats[y]) : 0;
        }
      }
      live.current.cloudCover = cover;
      live.current.cloudU = u;
      live.current.cloudV = v;
    } else {
      live.current.cloudCover = null;
      cloudCanvas.current?.getContext("2d")!.clearRect(0, 0, CLOUD_W, CLOUD_H);
    }
    const m = map.current;
    if (m && ready) {
      const src = m.getSource("clouds") as CanvasSource | undefined;
      if (layers.clouds) src?.play();
      else src?.pause();
    }
  }, [ready, step, layers.clouds, layers.wind]);

  // Animationsloop: moln som flyter med vinden + vindpartiklar
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const pc = particleCanvas.current!;
    const pctx = pc.getContext("2d")!;
    const cctx = cloudCanvas.current!.getContext("2d")!;
    const NOISE = 256;
    const noise = makeNoise(NOISE, 11);
    const img = cctx.createImageData(CLOUD_W, CLOUD_H);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const PERIOD = 6; // sekunder per flödescykel
    let raf = 0;
    let last = performance.now();
    let lastCloud = 0;
    let clock = 0;

    type P = { lon: number; lat: number; age: number; max: number };
    let parts: P[] = [];
    const spawn = (p: P) => {
      const b = m.getBounds();
      const west = Math.max(-180, b.getWest());
      const east = Math.min(180, b.getEast());
      const south = Math.max(-80, b.getSouth());
      const north = Math.min(80, b.getNorth());
      p.lon = west + Math.random() * (east - west);
      p.lat = south + Math.random() * (north - south);
      p.age = 0;
      p.max = 50 + Math.random() * 90;
    };
    const resize = () => {
      const r = container.current!.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      pc.width = r.width * dpr;
      pc.height = r.height * dpr;
      pc.style.width = `${r.width}px`;
      pc.style.height = `${r.height}px`;
      pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = reduce ? 0 : Math.max(500, Math.min(2500, Math.round((r.width * r.height) / 450)));
      parts = Array.from({ length: count }, () => {
        const p = { lon: 0, lat: 0, age: 0, max: 0 };
        spawn(p);
        p.age = Math.random() * p.max;
        return p;
      });
    };
    resize();
    const reset = () => {
      pctx.clearRect(0, 0, pc.width, pc.height);
      parts.forEach(spawn);
    };
    m.on("resize", resize);
    m.on("moveend", reset);
    m.on("movestart", () => pctx.clearRect(0, 0, pc.width, pc.height));

    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      clock += dt;
      const L = live.current;

      // Moln: brus som förs med 850 hPa-vinden (två faser som tonas in i varandra)
      if (L.cloudCover && !reduce && now - lastCloud > 66) {
        lastCloud = now;
        const ph1 = (clock % PERIOD) / PERIOD;
        const ph2 = ((clock + PERIOD / 2) % PERIOD) / PERIOD;
        const w1 = 1 - Math.abs(2 * ph1 - 1);
        const w2 = 1 - w1;
        const k = 0.9; // pixlar per (m/s · cykel)
        const breathe = 0.05 * Math.sin(clock * 0.6);
        const d = img.data;
        const cov = L.cloudCover;
        const U = L.cloudU!;
        const V = L.cloudV!;
        for (let y = 0; y < CLOUD_H; y++) {
          for (let x = 0; x < CLOUD_W; x++) {
            const i = y * CLOUD_W + x;
            const c = cov[i];
            const o = i * 4;
            if (c < 0.04) {
              d[o + 3] = 0;
              continue;
            }
            const du = U[i] * k * PERIOD;
            const dv = V[i] * k * PERIOD;
            const x1 = (((Math.floor(x - du * ph1) % NOISE) + NOISE) % NOISE) | 0;
            const y1 = (((Math.floor(y + dv * ph1) % NOISE) + NOISE) % NOISE) | 0;
            const x2 = (((Math.floor(x - du * ph2 + 97) % NOISE) + NOISE) % NOISE) | 0;
            const y2 = (((Math.floor(y + dv * ph2 + 53) % NOISE) + NOISE) % NOISE) | 0;
            const n = noise[y1 * NOISE + x1] * w1 + noise[y2 * NOISE + x2] * w2;
            const a = Math.max(0, Math.min(1, (n - (1 - c) + breathe) * 3 + c * 0.25));
            const shade = 240 - (1 - n) * 60;
            d[o] = shade;
            d[o + 1] = shade;
            d[o + 2] = Math.min(255, shade + 8);
            d[o + 3] = a * 225;
          }
        }
        cctx.putImageData(img, 0, 0);
      }

      // Vindpartiklar
      const step = L.step;
      const lvl = L.wind;
      if (step && lvl && step[lvl.u] && step[lvl.v] && parts.length > 0) {
        pctx.globalCompositeOperation = "destination-in";
        pctx.fillStyle = "rgba(0,0,0,0.93)";
        pctx.fillRect(0, 0, pc.width, pc.height);
        pctx.globalCompositeOperation = "source-over";
        const degPerPx = 360 / (512 * Math.pow(2, m.getZoom()));
        const kk = 0.13 * degPerPx * lvl.speedScale * dt * 60;
        pctx.beginPath();
        for (const p of parts) {
          const u = sampleGrid(step[lvl.u], p.lon, p.lat);
          const v = sampleGrid(step[lvl.v], p.lon, p.lat);
          const a = m.project([p.lon, p.lat]);
          p.lon += (u * kk) / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180));
          p.lat += v * kk;
          p.age++;
          if (p.age > p.max || p.lon < -180 || p.lon > 180 || Math.abs(p.lat) > 80) {
            spawn(p);
            continue;
          }
          const b = m.project([p.lon, p.lat]);
          pctx.moveTo(a.x, a.y);
          pctx.lineTo(b.x, b.y);
        }
        pctx.lineCap = "round";
        pctx.lineWidth = 2.4;
        pctx.strokeStyle = "rgba(2,6,23,0.35)";
        pctx.stroke();
        pctx.lineWidth = 1.1;
        pctx.strokeStyle = "rgba(255,255,255,0.92)";
        pctx.stroke();
      } else {
        pctx.clearRect(0, 0, pc.width, pc.height);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      m.off("resize", resize);
      m.off("moveend", reset);
    };
  }, [ready]);

  return (
    <div className={`relative ${className ?? "h-[72vh] w-full overflow-hidden rounded-xl"}`}>
      <div ref={container} className="h-full w-full" />
      <canvas ref={particleCanvas} className="pointer-events-none absolute inset-0" />
    </div>
  );
}
