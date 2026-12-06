"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import CellPanel, { type Snapshot } from "./CellPanel";
import { GRID_CELLS, GRID_SIZE } from "@/lib/grid";
import { BASE_LAYERS, PRECIP_STOPS, WIND_LEVELS, describe } from "@/lib/layers";
import { createClient } from "@/lib/supabase/client";
import { SCORE_VAR, type ColorStop } from "@/lib/variables";
import { loadManifest, loadStep, type Manifest, type Step } from "@/lib/weather";
import type { WorldLayers } from "./WorldMap";

const WorldMap = dynamic(() => import("./WorldMap"), {
  ssr: false,
  loading: () => <div className="h-[72vh] w-full animate-pulse rounded-xl bg-slate-800" />,
});

type BaseKey = string; // "none" | "seed" | BASE_LAYERS[].key
type WindKey = (typeof WIND_LEVELS)[number]["key"] | "none";

function fmtLocal(iso: string) {
  return new Date(iso).toLocaleString("sv-SE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function hornCellAt(lon: number, lat: number) {
  return GRID_CELLS.find((c) => Math.abs(c.lon - lon) <= GRID_SIZE / 2 && Math.abs(c.lat - lat) <= GRID_SIZE / 2) ?? null;
}

export default function WeatherDashboard() {
  const supabase = useMemo(() => createClient(), []);
  const [manifest, setManifest] = useState<Manifest | null | undefined>(undefined);
  const [idx, setIdx] = useState(0);
  const [step, setStep] = useState<Step | null>(null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);

  const [baseKey, setBaseKey] = useState<BaseKey>("temp");
  const [opacity, setOpacity] = useState(0.6);
  const [precip, setPrecip] = useState(true);
  const [clouds, setClouds] = useState(true);
  const [wind, setWind] = useState<WindKey>("10");
  const [panelOpen, setPanelOpen] = useState(true);

  const [point, setPoint] = useState<[number, number] | null>(null);
  const [hornTimes, setHornTimes] = useState<string[]>([]);
  const [seedSnap, setSeedSnap] = useState<Snapshot[]>([]);
  const [detailCell, setDetailCell] = useState<number | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  // Fäll ihop lagerpanelen på mobil
  useEffect(() => {
    if (window.innerWidth < 640) setPanelOpen(false);
  }, []);

  // Manifest + starttid närmast nu
  useEffect(() => {
    loadManifest().then((m) => {
      setManifest(m);
      if (!m) return;
      const now = Date.now();
      let best = 0;
      m.steps.forEach((s, i) => {
        if (Math.abs(Date.parse(s.time) - now) < Math.abs(Date.parse(m.steps[best].time) - now)) best = i;
      });
      setIdx(best);
    });
    supabase.rpc("forecast_times").then(({ data }) =>
      setHornTimes((data ?? []).map((x: { valid_time: string }) => new Date(x.valid_time).toISOString())),
    );
  }, [supabase]);

  const current = manifest?.steps.at(idx) ?? null;

  // Ladda tidssteg (+ förladda nästa)
  useEffect(() => {
    if (!manifest || !current) return;
    let cancelled = false;
    setLoading(true);
    loadStep(manifest, current.file)
      .then((s) => !cancelled && setStep(s))
      .finally(() => !cancelled && setLoading(false));
    const next = manifest.steps.at((idx + 1) % manifest.steps.length);
    if (next) loadStep(manifest, next.file).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [manifest, current, idx]);

  // Uppspelning
  useEffect(() => {
    if (!playing || !manifest) return;
    const t = setTimeout(() => setIdx((i) => (i + 1) % manifest.steps.length), 1300);
    return () => clearTimeout(t);
  }, [playing, idx, manifest]);

  // Seedbarhet för Afrikas horn vid närmaste tid
  const hornTime = useMemo(() => {
    if (!current || hornTimes.length === 0) return null;
    const t = Date.parse(current.time);
    return hornTimes.reduce((a, b) => (Math.abs(Date.parse(b) - t) < Math.abs(Date.parse(a) - t) ? b : a));
  }, [current, hornTimes]);

  useEffect(() => {
    if (!hornTime) return;
    supabase.rpc("forecast_snapshot", { p_time: hornTime }).then(({ data }) => setSeedSnap((data ?? []) as Snapshot[]));
  }, [supabase, hornTime]);

  const seedValues = useMemo(() => {
    const out: Record<number, number> = {};
    seedSnap.forEach((s) => s.score != null && (out[s.cell_id] = s.score));
    return out;
  }, [seedSnap]);

  const base = BASE_LAYERS.find((b) => b.key === baseKey) ?? null;
  const layers: WorldLayers = useMemo(
    () => ({
      base,
      baseOpacity: opacity,
      precip,
      clouds,
      wind: wind === "none" ? null : wind,
      seed: baseKey === "seed" ? seedValues : null,
      seedStops: SCORE_VAR.stops,
    }),
    [base, opacity, precip, clouds, wind, baseKey, seedValues],
  );

  const info = point && step ? describe(step, point[0], point[1]) : null;
  const hornCell = point ? hornCellAt(point[0], point[1]) : null;
  const hornScore = hornCell ? seedSnap.find((s) => s.cell_id === hornCell.id)?.score ?? null : null;

  if (manifest === null) {
    return (
      <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
        Ingen global väderdata ännu. Kör workflowet &quot;Datainsamling&quot; med jobbet <code>global</code> i GitHub Actions.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="relative">
        <WorldMap step={step} layers={layers} marker={point} onClick={(lon, lat) => setPoint([lon, lat])} />

        {/* Lagerpanel */}
        <div className="absolute left-3 top-3 w-64 max-w-[calc(100%-4.5rem)] rounded-xl bg-slate-900/85 text-sm text-slate-100 shadow-lg backdrop-blur">
          <button onClick={() => setPanelOpen(!panelOpen)} className="flex w-full items-center justify-between px-3 py-2 font-semibold">
            <span>Lager</span>
            <span className="text-slate-400">{panelOpen ? "▲" : "▼"}</span>
          </button>
          {panelOpen && (
            <div className="space-y-3 px-3 pb-3">
              <div>
                <div className="mb-1 text-xs uppercase tracking-wide text-slate-400">Färg i bakgrunden</div>
                {[{ key: "none", label: "Ingen" }, ...BASE_LAYERS, { key: "seed", label: "Seedbarhet (Afrikas horn)" }].map((b) => (
                  <label key={b.key} className="flex cursor-pointer items-center gap-2 py-0.5">
                    <input type="radio" name="base" checked={baseKey === b.key} onChange={() => setBaseKey(b.key)} />
                    {b.label}
                  </label>
                ))}
                {base && (
                  <label className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                    Styrka
                    <input type="range" min={0.2} max={0.9} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="flex-1" />
                  </label>
                )}
              </div>
              <div>
                <div className="mb-1 text-xs uppercase tracking-wide text-slate-400">Ovanpå</div>
                <label className="flex items-center gap-2 py-0.5">
                  <input type="checkbox" checked={precip} onChange={(e) => setPrecip(e.target.checked)} /> Nederbörd
                </label>
                <label className="flex items-center gap-2 py-0.5">
                  <input type="checkbox" checked={clouds} onChange={(e) => setClouds(e.target.checked)} /> Moln
                </label>
                <label className="flex items-center gap-2 py-0.5">
                  <input type="checkbox" checked={wind !== "none"} onChange={(e) => setWind(e.target.checked ? "10" : "none")} /> Vind
                </label>
                {wind !== "none" && (
                  <select value={wind} onChange={(e) => setWind(e.target.value as WindKey)} className="mt-1 w-full rounded bg-slate-800 px-2 py-1 text-xs">
                    {WIND_LEVELS.map((w) => (
                      <option key={w.key} value={w.key}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Info om klickad punkt */}
        {info && point && (
          <div className="absolute right-3 top-14 w-72 max-w-[calc(100%-1.5rem)] rounded-xl bg-white/95 p-3 text-sm shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <div className="font-semibold">{info.headline}</div>
              <button onClick={() => setPoint(null)} className="text-slate-400" aria-label="Stäng">
                ✕
              </button>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {Math.abs(point[1]).toFixed(1)}°{point[1] >= 0 ? "N" : "S"}, {Math.abs(point[0]).toFixed(1)}°{point[0] >= 0 ? "Ö" : "V"}
            </div>
            <table className="mt-2 w-full text-xs">
              <tbody>
                {info.rows.map(([k, v]) => (
                  <tr key={k} className="border-b border-slate-100">
                    <td className="py-0.5 text-slate-500">{k}</td>
                    <td className="py-0.5 text-right font-medium">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {hornCell && (
              <div className="mt-2 rounded-md bg-sky-50 p-2 text-xs">
                <div>
                  Seedbarhet: <span className="font-semibold">{hornScore ?? "–"}/100</span>
                  {hornCell.land_frac < 0.3 && " (hav – ingen seedning)"}
                </div>
                <button
                  onClick={() => {
                    setDetailCell(hornCell.id);
                    setTimeout(() => detailRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
                  }}
                  className="mt-1 text-sky-800 underline"
                >
                  Visa alla värden och AI-bedömning
                </button>
              </div>
            )}
          </div>
        )}

        {/* Tid */}
        <div className="absolute bottom-3 left-3 right-3 rounded-xl bg-slate-900/85 px-3 py-2 text-sm text-slate-100 shadow-lg backdrop-blur sm:right-auto sm:w-[28rem]">
          <div className="flex items-center gap-2">
            <button onClick={() => setPlaying(!playing)} className="rounded-full bg-sky-600 px-3 py-1 text-xs font-semibold">
              {playing ? "❚❚ Paus" : "▶ Spela"}
            </button>
            <span className="font-medium">{current ? fmtLocal(current.time) : "–"}</span>
            {loading && <span className="text-xs text-slate-400">laddar…</span>}
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0, (manifest?.steps.length ?? 1) - 1)}
            value={idx}
            onChange={(e) => setIdx(Number(e.target.value))}
            className="mt-1 w-full"
          />
        </div>

        {/* Teckenförklaring */}
        <div className="absolute bottom-24 right-3 space-y-2 sm:bottom-10">
          {base && <Legend title={`${base.label} (${base.unit})`} stops={base.stops} />}
          {baseKey === "seed" && <Legend title="Seedbarhet (poäng)" stops={SCORE_VAR.stops} />}
          {precip && <Legend title="Nederbörd (mm/h)" stops={PRECIP_STOPS} />}
        </div>
      </div>

      <p className="text-xs text-slate-500">
        Prognos från NOAA GFS (körning {manifest ? new Date(manifest.run).toLocaleString("sv-SE") : "–"}), 1° upplösning, var tredje
        timme 72 timmar framåt. Tryck var som helst på kartan för vädret där. Molnen är en visualisering av prognosens molnmängd,
        inte satellitbilder.
      </p>

      {detailCell != null && (
        <div ref={detailRef} className="grid gap-4 lg:grid-cols-[1fr_380px]">
          <div className="rounded-lg bg-white p-4 text-sm text-slate-600 ring-1 ring-slate-200">
            Detaljerna för Afrikas horn kommer från en mer detaljerad prognos (Open-Meteo) med 58 variabler per timme, bland annat
            vind, fukt och temperatur på fyra höjder. Den används också för seedbarhetspoängen.
            <button onClick={() => setDetailCell(null)} className="ml-2 text-sky-800 underline">
              Stäng
            </button>
          </div>
          <CellPanel
            cellId={detailCell}
            time={hornTime}
            snapshot={seedSnap.find((s) => s.cell_id === detailCell) ?? null}
            rain30={null}
          />
        </div>
      )}
    </div>
  );
}

function Legend({ title, stops }: { title: string; stops: ColorStop[] }) {
  const gradient = `linear-gradient(to right, ${stops.map(([, c], i) => `${c} ${(i / (stops.length - 1)) * 100}%`).join(", ")})`;
  return (
    <div className="w-56 rounded-lg bg-slate-900/85 px-2 py-1.5 text-[11px] text-slate-200 shadow backdrop-blur">
      <div className="mb-1">{title}</div>
      <div className="h-2 rounded" style={{ background: gradient }} />
      <div className="mt-0.5 flex justify-between text-slate-400">
        <span>{stops[0][0]}</span>
        <span>{stops[Math.floor(stops.length / 2)][0]}</span>
        <span>{stops.at(-1)![0]}</span>
      </div>
    </div>
  );
}
