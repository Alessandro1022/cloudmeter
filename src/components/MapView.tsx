"use client";

import * as maplibregl from "maplibre-gl";
import type { CanvasSource, ExpressionSpecification, GeoJSONSource, MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { BBOX, buildField, colorScale, makeNoise, sample, type Field } from "@/lib/field";
import { GRID_CELLS, GRID_SIZE, gridGeoJSON } from "@/lib/grid";

export type { ColorStop } from "@/lib/variables";
import type { ColorStop } from "@/lib/variables";

type Props = {
  values?: Record<number, number | null | undefined>;
  stops?: ColorStop[];
  /** Mjukt interpolerat färgfält i stället för rutor. */
  smooth?: boolean;
  /** Visa rutnätets linjer. */
  showGrid?: boolean;
  /** Klipp färgfältet efter land (för data som bara finns över land, t.ex. CHIRPS-regn). */
  clipToLand?: boolean;
  /** Molntäcke 0–100 per cell → animerade moln. */
  clouds?: Record<number, number> | null;
  /** Vind per cell [u, v] i m/s → animerade vindpartiklar. */
  wind?: Record<number, [number, number]> | null;
  /** Celler som markeras, t.ex. målområde och kontrollområde. */
  highlight?: { ids: number[]; color: string }[];
  selectedId?: number | null;
  onCellClick?: (id: number) => void;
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
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-bidragsgivare',
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.6, "raster-opacity": 0.85 } }],
};

// Rasterupplösning för färgfält och moln: 0,08° per pixel.
const RES = 0.08;
const W = Math.round((BBOX.east - BBOX.west) / RES);
const H = Math.round((BBOX.north - BBOX.south) / RES);
const CORNERS: [[number, number], [number, number], [number, number], [number, number]] = [
  [BBOX.west, BBOX.north],
  [BBOX.east, BBOX.north],
  [BBOX.east, BBOX.south],
  [BBOX.west, BBOX.south],
];
const CELL_KEYS = new Set(GRID_CELLS.map((c) => `${Math.floor(c.lon / GRID_SIZE)}:${Math.floor(c.lat / GRID_SIZE)}`));
const insideGrid = (lon: number, lat: number) => CELL_KEYS.has(`${Math.floor(lon / GRID_SIZE)}:${Math.floor(lat / GRID_SIZE)}`);

function fillColor(stops: ColorStop[]): ExpressionSpecification {
  const flat = stops.flatMap(([v, c]) => [v, c]);
  return [
    "case",
    ["==", ["get", "value"], null],
    "rgba(0,0,0,0)",
    ["interpolate", ["linear"], ["get", "value"], ...flat],
  ] as unknown as ExpressionSpecification;
}

function makeCanvas() {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  return c;
}

/** Landkonturer som Path2D i rasterns pixelkoordinater (för att klippa bort hav). */
async function loadMask(): Promise<Path2D | null> {
  try {
    const gj = await fetch("/region.geojson").then((r) => r.json());
    const path = new Path2D();
    for (const f of gj.features) {
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const poly of polys) {
        for (const ring of poly as number[][][]) {
          ring.forEach(([lon, lat], k) => {
            const x = ((lon - BBOX.west) / (BBOX.east - BBOX.west)) * W;
            const y = ((BBOX.north - lat) / (BBOX.north - BBOX.south)) * H;
            if (k === 0) path.moveTo(x, y);
            else path.lineTo(x, y);
          });
          path.closePath();
        }
      }
    }
    return path;
  } catch {
    return null;
  }
}

export default function MapView({
  values = {},
  stops = [[0, "#eef"], [1, "#00f"]],
  smooth = false,
  showGrid = true,
  clipToLand = false,
  clouds = null,
  wind = null,
  highlight = [],
  selectedId = null,
  onCellClick,
  className,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const particleCanvas = useRef<HTMLCanvasElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const clickRef = useRef(onCellClick);
  clickRef.current = onCellClick;

  // Delad animationsstatus (ändras utan omrendering).
  const heatCanvas = useRef<HTMLCanvasElement | null>(null);
  const cloudCanvas = useRef<HTMLCanvasElement | null>(null);
  const mask = useRef<Path2D | null>(null);
  const cloudFrac = useRef<Float32Array | null>(null);
  const drift = useRef<[number, number]>([0, 0]);
  const windU = useRef<Field | null>(null);
  const windV = useRef<Field | null>(null);

  useEffect(() => {
    if (!container.current || map.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: BASEMAP,
      center: [42.5, 6.5],
      zoom: 3.9,
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    heatCanvas.current = makeCanvas();
    cloudCanvas.current = makeCanvas();
    loadMask().then((p) => (mask.current = p));

    m.on("load", () => {
      m.addSource("grid", { type: "geojson", data: gridGeoJSON(), promoteId: "id" });
      m.addSource("region", { type: "geojson", data: "/region.geojson" });
      m.addSource("heat", { type: "canvas", canvas: heatCanvas.current!, coordinates: CORNERS, animate: true });
      m.addSource("clouds", { type: "canvas", canvas: cloudCanvas.current!, coordinates: CORNERS, animate: true });
      m.addLayer({ id: "heat", type: "raster", source: "heat", paint: { "raster-opacity": 0.78, "raster-resampling": "linear", "raster-fade-duration": 0 } });
      m.addLayer({ id: "grid-fill", type: "fill", source: "grid", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.65 } });
      m.addLayer({ id: "grid-line", type: "line", source: "grid", paint: { "line-color": "#64748b", "line-width": 0.6, "line-opacity": 0.45 } });
      m.addLayer({ id: "clouds", type: "raster", source: "clouds", paint: { "raster-opacity": 1, "raster-resampling": "linear", "raster-fade-duration": 0 } });
      m.addLayer({
        id: "region-line",
        type: "line",
        source: "region",
        paint: {
          "line-color": ["case", ["get", "focus"], "#0f172a", "#475569"],
          "line-width": ["case", ["get", "focus"], 1.3, 0.7],
          "line-opacity": ["case", ["get", "focus"], 0.9, 0.6],
        },
      });
      m.addLayer({ id: "grid-highlight-fill", type: "fill", source: "grid", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.35 } });
      m.addLayer({ id: "grid-highlight", type: "line", source: "grid", paint: { "line-color": "rgba(0,0,0,0)", "line-width": 2.5 } });
      m.addLayer({
        id: "grid-selected",
        type: "line",
        source: "grid",
        filter: ["==", ["get", "id"], -1],
        paint: { "line-color": "#111827", "line-width": 3 },
      });
      m.on("click", "grid-fill", (e: MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === "number") clickRef.current?.(id);
      });
      m.on("mouseenter", "grid-fill", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "grid-fill", () => (m.getCanvas().style.cursor = ""));
      setReady(true);
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      setReady(false);
    };
  }, []);

  // Rutor, markeringar och val.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("grid") as GeoJSONSource | undefined)?.setData(gridGeoJSON(values));
    m.setPaintProperty("grid-fill", "fill-color", smooth ? "rgba(0,0,0,0)" : fillColor(stops));
    m.setLayoutProperty("grid-line", "visibility", showGrid ? "visible" : "none");
    if (highlight.length > 0) {
      const match: unknown[] = ["match", ["get", "id"]];
      const seen = new Set<number>();
      for (const h of highlight) {
        const ids = h.ids.filter((id) => !seen.has(id));
        ids.forEach((id) => seen.add(id));
        if (ids.length > 0) match.push(ids, h.color);
      }
      match.push("rgba(0,0,0,0)");
      const expr = (match.length > 3 ? match : "rgba(0,0,0,0)") as ExpressionSpecification;
      m.setPaintProperty("grid-highlight", "line-color", expr);
      m.setPaintProperty("grid-highlight-fill", "fill-color", expr);
    } else {
      m.setPaintProperty("grid-highlight", "line-color", "rgba(0,0,0,0)");
      m.setPaintProperty("grid-highlight-fill", "fill-color", "rgba(0,0,0,0)");
    }
    m.setFilter("grid-selected", ["==", ["get", "id"], selectedId ?? -1]);
  }, [ready, values, stops, smooth, showGrid, highlight, selectedId]);

  // Mjukt färgfält (ritas om när värdena ändras).
  useEffect(() => {
    const canvas = heatCanvas.current;
    if (!canvas || !ready) return;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, W, H);
    const field = smooth ? buildField(values) : null;
    if (!field?.valid) return;
    const color = colorScale(stops);
    const img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      const lat = BBOX.north - (y + 0.5) * RES;
      for (let x = 0; x < W; x++) {
        const lon = BBOX.west + (x + 0.5) * RES;
        const [r, g, b] = color(sample(field, lon, lat));
        const k = (y * W + x) * 4;
        img.data[k] = r;
        img.data[k + 1] = g;
        img.data[k + 2] = b;
        img.data[k + 3] = 255;
      }
    }
    const tmp = makeCanvas();
    tmp.getContext("2d")!.putImageData(img, 0, 0);
    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      ctx.save();
      if (clipToLand && mask.current) ctx.clip(mask.current);
      ctx.drawImage(tmp, 0, 0);
      ctx.restore();
    };
    draw();
    if (clipToLand && !mask.current) setTimeout(draw, 500); // masken laddas asynkront första gången
  }, [ready, values, stops, smooth, clipToLand]);

  // Molnandel per pixel + vindfält för animationerna.
  useEffect(() => {
    if (clouds) {
      const f = buildField(clouds);
      if (f.valid) {
        const frac = new Float32Array(W * H);
        for (let y = 0; y < H; y++) {
          const lat = BBOX.north - (y + 0.5) * RES;
          for (let x = 0; x < W; x++) frac[y * W + x] = Math.max(0, Math.min(1, sample(f, BBOX.west + (x + 0.5) * RES, lat) / 100));
        }
        cloudFrac.current = frac;
      } else cloudFrac.current = null;
    } else cloudFrac.current = null;

    if (wind) {
      const u: Record<number, number> = {};
      const v: Record<number, number> = {};
      let su = 0;
      let sv = 0;
      let n = 0;
      for (const [id, [uu, vv]] of Object.entries(wind)) {
        u[Number(id)] = uu;
        v[Number(id)] = vv;
        su += uu;
        sv += vv;
        n++;
      }
      windU.current = buildField(u);
      windV.current = buildField(v);
      drift.current = n ? [su / n, sv / n] : [0, 0];
    } else {
      windU.current = null;
      windV.current = null;
    }
    if (!clouds && cloudCanvas.current) cloudCanvas.current.getContext("2d")!.clearRect(0, 0, W, H);
  }, [clouds, wind]);

  // Animationsloop: moln som driver och "andas", vindpartiklar med svansar.
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const pc = particleCanvas.current!;
    const pctx = pc.getContext("2d")!;
    const cctx = cloudCanvas.current!.getContext("2d")!;
    const noise = makeNoise(128);
    const NOISE = 128;
    const cloudImg = cctx.createImageData(W, H);
    const tmp = makeCanvas();
    const tctx = tmp.getContext("2d")!;
    let raf = 0;
    let last = performance.now();
    let lastCloud = 0;
    let ox = 0;
    let oy = 0;

    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const COUNT = reduce ? 0 : 1600;
    type P = { lon: number; lat: number; age: number; max: number };
    const spawn = (p: P) => {
      for (let tries = 0; tries < 20; tries++) {
        p.lon = BBOX.west + Math.random() * (BBOX.east - BBOX.west);
        p.lat = BBOX.south + Math.random() * (BBOX.north - BBOX.south);
        if (insideGrid(p.lon, p.lat)) break;
      }
      p.age = 0;
      p.max = 40 + Math.random() * 80;
    };
    const parts: P[] = Array.from({ length: COUNT }, () => {
      const p = { lon: 0, lat: 0, age: 0, max: 0 };
      spawn(p);
      p.age = Math.random() * p.max;
      return p;
    });

    const resize = () => {
      const r = container.current!.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      pc.width = r.width * dpr;
      pc.height = r.height * dpr;
      pc.style.width = `${r.width}px`;
      pc.style.height = `${r.height}px`;
      pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const clear = () => pctx.clearRect(0, 0, pc.width, pc.height);
    m.on("resize", resize);
    m.on("movestart", clear);
    m.on("move", clear);

    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;

      // Moln (~20 bilder/s)
      const frac = cloudFrac.current;
      if (frac && now - lastCloud > 50 && !reduce) {
        lastCloud = now;
        const [du, dv] = drift.current;
        ox -= (du * 1.2 + 0.6) * dt * 4; // pixlar per sekund ≈ vindstyrka
        oy += dv * 1.2 * dt * 4;
        const breathe = 0.06 * Math.sin(now / 2400);
        const d = cloudImg.data;
        for (let y = 0; y < H; y++) {
          const ny = (((Math.floor(y + oy) % NOISE) + NOISE) % NOISE) * NOISE;
          const ny2 = (((Math.floor(y * 0.5 + oy * 0.6) % NOISE) + NOISE) % NOISE) * NOISE;
          for (let x = 0; x < W; x++) {
            const k = y * W + x;
            const cover = frac[k];
            const o = k * 4;
            if (cover < 0.03) {
              d[o + 3] = 0;
              continue;
            }
            const nx = ((Math.floor(x + ox) % NOISE) + NOISE) % NOISE;
            const nx2 = ((Math.floor(x * 0.5 + ox * 0.6) % NOISE) + NOISE) % NOISE;
            const n = 0.65 * noise[ny + nx] + 0.35 * noise[ny2 + nx2];
            const a = Math.max(0, Math.min(1, (n - (1 - cover) + breathe) * 3.2 + cover * 0.12));
            const shade = 255 - (1 - n) * 55;
            d[o] = shade;
            d[o + 1] = shade;
            d[o + 2] = Math.min(255, shade + 6);
            d[o + 3] = a * 215;
          }
        }
        tctx.putImageData(cloudImg, 0, 0);
        cctx.clearRect(0, 0, W, H);
        cctx.drawImage(tmp, 0, 0);
      }

      // Vindpartiklar
      const U = windU.current;
      const V = windV.current;
      if (U?.valid && V?.valid && COUNT > 0) {
        pctx.globalCompositeOperation = "destination-in";
        pctx.fillStyle = "rgba(0,0,0,0.92)";
        pctx.fillRect(0, 0, pc.width, pc.height);
        pctx.globalCompositeOperation = "source-over";
        pctx.lineWidth = 1.3;
        pctx.lineCap = "round";
        const zoomK = 0.0016 * Math.pow(2, 4.6 - m.getZoom()) * 60 * dt;
        pctx.beginPath();
        for (const p of parts) {
          const u = sample(U, p.lon, p.lat);
          const v = sample(V, p.lon, p.lat);
          const a = m.project([p.lon, p.lat]);
          p.lon += (u * zoomK) / Math.cos((p.lat * Math.PI) / 180);
          p.lat += v * zoomK;
          p.age++;
          if (p.age > p.max || !insideGrid(p.lon, p.lat)) {
            spawn(p);
            continue;
          }
          const b = m.project([p.lon, p.lat]);
          pctx.moveTo(a.x, a.y);
          pctx.lineTo(b.x, b.y);
        }
        pctx.lineWidth = 2.6;
        pctx.strokeStyle = "rgba(15,23,42,0.28)";
        pctx.stroke();
        pctx.lineWidth = 1.2;
        pctx.strokeStyle = "rgba(255,255,255,0.95)";
        pctx.stroke();
      } else {
        clear();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      m.off("resize", resize);
      m.off("movestart", clear);
      m.off("move", clear);
    };
  }, [ready]);

  // Pausa canvas-källor när inget animeras (sparar batteri).
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const src = m.getSource("clouds") as CanvasSource | undefined;
    if (clouds) src?.play();
    else src?.pause();
  }, [ready, clouds]);

  return (
    <div className={`relative ${className ?? "h-[60vh] w-full overflow-hidden rounded-lg"}`}>
      <div ref={container} className="h-full w-full" />
      <canvas ref={particleCanvas} className="pointer-events-none absolute inset-0" />
    </div>
  );
}
