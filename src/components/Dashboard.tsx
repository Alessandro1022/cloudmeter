"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import CellPanel from "./CellPanel";
import { createClient } from "@/lib/supabase/client";
import { windUV } from "@/lib/field";
import { GROUPS, RAIN30_VAR, VAR_BY_KEY, VARIABLES, WIND_LEVELS, fmt, type ColorStop } from "@/lib/variables";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="h-[60vh] w-full animate-pulse rounded-lg bg-slate-100" />,
});

export type Snapshot = { cell_id: number; vars: Record<string, number>; score: number | null; reasons: string[] | null };
type RainRow = { cell_id: number; mm: number; last_day: string };

function fmtTime(iso: string) {
  return new Date(iso).toLocaleString("sv-SE", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " UTC";
}

export default function Dashboard() {
  const supabase = useMemo(() => createClient(), []);
  const [times, setTimes] = useState<string[]>([]);
  const [timeIdx, setTimeIdx] = useState(0);
  const [varKey, setVarKey] = useState("score");
  const [windLevel, setWindLevel] = useState<string>("steer");
  const [snapshot, setSnapshot] = useState<Snapshot[]>([]);
  const [rain, setRain] = useState<RainRow[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [smooth, setSmooth] = useState(true);
  const [showClouds, setShowClouds] = useState(true);
  const [playing, setPlaying] = useState(false);
  const cache = useRef(new Map<string, Snapshot[]>());

  useEffect(() => {
    (async () => {
      const [t, r] = await Promise.all([supabase.rpc("forecast_times"), supabase.rpc("rain_last_days", { days: 30 })]);
      const list: string[] = (t.data ?? []).map((x: { valid_time: string }) => new Date(x.valid_time).toISOString());
      setTimes(list);
      setRain(r.data ?? []);
      const now = Date.now();
      const idx = list.findIndex((x) => new Date(x).getTime() >= now - 30 * 60 * 1000);
      setTimeIdx(Math.max(0, idx));
      if (list.length === 0) setLoading(false);
    })();
  }, [supabase]);

  const time = times.at(timeIdx);

  useEffect(() => {
    if (!time) return;
    let cancelled = false;
    const cached = cache.current.get(time);
    if (cached) {
      setSnapshot(cached);
      setLoading(false);
      return;
    }
    setLoading(true);
    supabase.rpc("forecast_snapshot", { p_time: time }).then(({ data }) => {
      const snap = (data ?? []) as Snapshot[];
      cache.current.set(time, snap);
      if (cancelled) return;
      setSnapshot(snap);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, time]);

  // Uppspelning: tre timmar per steg. Nästa tidpunkt förladdas.
  useEffect(() => {
    if (!playing || times.length === 0) return;
    const next = times.at((timeIdx + 3) % times.length);
    if (next && !cache.current.has(next)) {
      supabase.rpc("forecast_snapshot", { p_time: next }).then(({ data }) => cache.current.set(next, (data ?? []) as Snapshot[]));
    }
    const id = setTimeout(() => setTimeIdx((i) => (i + 3 >= times.length ? 0 : i + 3)), 1400);
    return () => clearTimeout(id);
  }, [playing, timeIdx, times, supabase]);

  const def = varKey === "rain30" ? RAIN30_VAR : VAR_BY_KEY[varKey];

  const values = useMemo(() => {
    const out: Record<number, number> = {};
    if (varKey === "rain30") rain.forEach((r) => (out[r.cell_id] = r.mm));
    else if (varKey === "score") snapshot.forEach((s) => s.score != null && (out[s.cell_id] = s.score));
    else snapshot.forEach((s) => typeof s.vars[varKey] === "number" && (out[s.cell_id] = s.vars[varKey]));
    return out;
  }, [varKey, snapshot, rain]);

  const wind = useMemo(() => {
    const lvl = WIND_LEVELS.find((w) => w.key === windLevel);
    if (!lvl || snapshot.length === 0) return null;
    const out: Record<number, [number, number]> = {};
    for (const s of snapshot) {
      const dir = s.vars[lvl.dir];
      const speed = s.vars[lvl.speed];
      if (typeof dir === "number" && typeof speed === "number") out[s.cell_id] = windUV(speed, dir);
    }
    return out;
  }, [snapshot, windLevel]);

  const clouds = useMemo(() => {
    if (!showClouds || snapshot.length === 0) return null;
    const out: Record<number, number> = {};
    for (const s of snapshot) {
      const low = s.vars.cloud_cover_low ?? 0;
      const mid = s.vars.cloud_cover_mid ?? 0;
      const high = s.vars.cloud_cover_high ?? 0;
      out[s.cell_id] = Math.min(100, Math.max(low, mid, high * 0.6));
    }
    return out;
  }, [snapshot, showClouds]);

  const stats = useMemo(() => {
    const vals = Object.values(values);
    if (vals.length === 0) return null;
    const sorted = [...vals].sort((a, b) => a - b);
    return { min: sorted[0], max: sorted.at(-1)!, median: sorted[Math.floor(sorted.length / 2)] };
  }, [values]);

  const top = useMemo(
    () =>
      [...snapshot]
        .filter((s) => (s.score ?? 0) > 0)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
        .slice(0, 5),
    [snapshot],
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <select value={varKey} onChange={(e) => setVarKey(e.target.value)} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
            {GROUPS.map((g) => (
              <optgroup key={g} label={g}>
                {VARIABLES.filter((v) => v.group === g).map((v) => (
                  <option key={v.key} value={v.key}>
                    {v.label}
                    {v.unit ? ` (${v.unit})` : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <select value={windLevel} onChange={(e) => setWindLevel(e.target.value)} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="none">Ingen vindanimation</option>
            {WIND_LEVELS.map((w) => (
              <option key={w.key} value={w.key}>
                Vind: {w.label}
              </option>
            ))}
          </select>
        </div>

        {varKey !== "rain30" && (
          <div className="rounded-md bg-white px-3 py-2 ring-1 ring-slate-200">
            <div className="flex items-center justify-between text-sm">
              <button onClick={() => setTimeIdx(Math.max(0, timeIdx - 3))} className="px-2 text-slate-600" aria-label="Bakåt">◀</button>
              <button
                onClick={() => setPlaying(!playing)}
                className={`rounded-full px-3 py-0.5 text-xs ${playing ? "bg-sky-800 text-white" : "bg-slate-100 text-slate-700"}`}
              >
                {playing ? "❚❚ Paus" : "▶ Spela"}
              </button>
              <span className="font-medium">{time ? fmtTime(time) : "Ingen prognos ännu"}</span>
              <button onClick={() => setTimeIdx(Math.min(times.length - 1, timeIdx + 3))} className="px-2 text-slate-600" aria-label="Framåt">▶</button>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(0, times.length - 1)}
              value={timeIdx}
              onChange={(e) => setTimeIdx(Number(e.target.value))}
              className="w-full"
            />
          </div>
        )}

        <div className="flex flex-wrap gap-3 text-sm text-slate-700">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={smooth} onChange={(e) => setSmooth(e.target.checked)} /> Mjukt färgfält
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showClouds} onChange={(e) => setShowClouds(e.target.checked)} /> Animerade moln
          </label>
        </div>

        <div className="relative">
          <MapView
            values={values}
            stops={def.stops}
            smooth={smooth}
            clipToLand={varKey === "rain30"}
            showGrid={!smooth}
            clouds={clouds}
            wind={windLevel === "none" ? null : wind}
            selectedId={selected}
            onCellClick={setSelected}
          />
          {loading && <div className="absolute left-2 top-2 rounded bg-white/90 px-2 py-1 text-xs">Laddar…</div>}
        </div>
        <Legend stops={def.stops} unit={def.unit} digits={def.digits} />
        <p className="text-xs text-slate-500">
          {def.hint ? `${def.hint} ` : ""}
          {stats ? `Min ${fmt(stats.min, def)} · median ${fmt(stats.median, def)} · max ${fmt(stats.max, def)}.` : "Ingen data för vald variabel."}
          {varKey === "rain30" ? " Källa: CHIRPS." : " Källa: GFS via Open-Meteo, härledda mått beräknade av CloudMeter."}
        </p>

        {varKey === "score" && top.length > 0 && (
          <div className="rounded-lg bg-white p-3 text-sm ring-1 ring-slate-200">
            <div className="mb-1 font-semibold">Bästa rutorna just nu</div>
            <ul className="space-y-1">
              {top.map((s) => (
                <li key={s.cell_id}>
                  <button onClick={() => setSelected(s.cell_id)} className="flex w-full justify-between text-left hover:text-sky-800">
                    <span>Cell {s.cell_id}</span>
                    <span className="font-semibold">{s.score}/100</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <CellPanel cellId={selected} time={time ?? null} snapshot={snapshot.find((s) => s.cell_id === selected) ?? null} rain30={rain.find((r) => r.cell_id === selected)?.mm ?? null} />
    </div>
  );
}

function Legend({ stops, unit, digits }: { stops: ColorStop[]; unit: string; digits?: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
      {stops.map(([v, c]) => (
        <span key={v} className="flex items-center gap-1">
          <span className="inline-block h-3 w-5 rounded-sm ring-1 ring-slate-200" style={{ background: c }} />
          {v.toLocaleString("sv-SE", { maximumFractionDigits: digits ?? 1 })}
        </span>
      ))}
      <span>{unit}</span>
    </div>
  );
}
