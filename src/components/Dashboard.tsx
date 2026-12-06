"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import type { ColorStop } from "./MapView";
import { cellLabel } from "@/lib/grid";

const MapView = dynamic(() => import("./MapView"), { ssr: false, loading: () => <div className="h-[60vh] w-full animate-pulse rounded-lg bg-slate-100" /> });

export type SeedRow = { cell_id: number; valid_time: string; score: number; reasons: string[] };
export type RainRow = { cell_id: number; mm: number; last_day: string };

type LayerKey = "s0" | "s24" | "s48" | "rain";

const SCORE_STOPS: ColorStop[] = [
  [0, "#f8fafc"],
  [30, "#bae6fd"],
  [60, "#38bdf8"],
  [80, "#0369a1"],
  [100, "#082f49"],
];
const RAIN_STOPS: ColorStop[] = [
  [0, "#fefce8"],
  [10, "#d9f99d"],
  [50, "#4ade80"],
  [150, "#15803d"],
  [300, "#14532d"],
];

export default function Dashboard({ times, seed, rain }: { times: string[]; seed: SeedRow[]; rain: RainRow[] }) {
  const [layer, setLayer] = useState<LayerKey>("s0");
  const [selected, setSelected] = useState<number | null>(null);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const layers: { key: LayerKey; label: string; time?: string }[] = [
    { key: "s0", label: "Seedbarhet nu", time: times[0] },
    { key: "s24", label: "+24 h", time: times[1] },
    { key: "s48", label: "+48 h", time: times[2] },
    { key: "rain", label: "Regn 30 dagar" },
  ];
  const current = layers.find((l) => l.key === layer)!;

  const values = useMemo(() => {
    const out: Record<number, number> = {};
    if (layer === "rain") rain.forEach((r) => (out[r.cell_id] = r.mm));
    else seed.filter((s) => s.valid_time === current.time).forEach((s) => (out[s.cell_id] = s.score));
    return out;
  }, [layer, rain, seed, current.time]);

  const selSeed = selected != null ? seed.filter((s) => s.cell_id === selected).sort((a, b) => a.valid_time.localeCompare(b.valid_time)) : [];
  const selRain = selected != null ? rain.find((r) => r.cell_id === selected) : undefined;
  const lastRainDay = rain.reduce((m, r) => (r.last_day > m ? r.last_day : m), "");

  async function explain() {
    if (selected == null) return;
    setLoading(true);
    setExplanation(null);
    try {
      const res = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cellId: selected, validTime: layer === "rain" ? times[0] : current.time }),
      });
      const json = await res.json();
      setExplanation(json.text ?? json.error ?? "Inget svar.");
    } catch {
      setExplanation("Kunde inte nå AI-tjänsten.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {layers.map((l) => (
            <button
              key={l.key}
              onClick={() => setLayer(l.key)}
              className={`rounded-full px-3 py-1.5 text-sm ${layer === l.key ? "bg-sky-800 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}
            >
              {l.label}
            </button>
          ))}
        </div>
        <MapView values={values} stops={layer === "rain" ? RAIN_STOPS : SCORE_STOPS} selectedId={selected} onCellClick={(id) => { setSelected(id); setExplanation(null); }} />
        <Legend stops={layer === "rain" ? RAIN_STOPS : SCORE_STOPS} unit={layer === "rain" ? "mm" : "poäng"} />
        <p className="text-xs text-slate-500">
          {layer === "rain"
            ? `CHIRPS, summa för 30 dagar fram till ${lastRainDay || "–"}.`
            : current.time
              ? `Prognos för ${new Date(current.time).toLocaleString("sv-SE", { timeZone: "UTC" })} UTC. Poängen är ett beslutsstöd, inte en garanti.`
              : "Ingen prognosdata ännu – kör workern 'forecast'."}
        </p>
      </div>

      <aside className="rounded-lg bg-white p-4 ring-1 ring-slate-200">
        {selected == null ? (
          <p className="text-sm text-slate-600">Tryck på en ruta i kartan för att se poäng, förklaring och regn.</p>
        ) : (
          <div className="space-y-3">
            <h2 className="font-semibold">{cellLabel(selected)}</h2>
            <div className="text-sm">
              <div className="text-slate-500">Regn senaste 30 dagar</div>
              <div className="text-lg font-semibold">{selRain ? `${selRain.mm.toFixed(0)} mm` : "–"}</div>
            </div>
            {selSeed.map((s) => (
              <div key={s.valid_time} className="rounded-md bg-slate-50 p-2 text-sm">
                <div className="flex justify-between">
                  <span>{new Date(s.valid_time).toLocaleString("sv-SE", { timeZone: "UTC", dateStyle: "short", timeStyle: "short" })} UTC</span>
                  <span className="font-semibold">{s.score}/100</span>
                </div>
                <ul className="mt-1 list-disc pl-4 text-xs text-slate-600">
                  {s.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            ))}
            <button onClick={explain} disabled={loading} className="w-full rounded-md bg-sky-800 px-3 py-2 text-sm text-white disabled:opacity-50">
              {loading ? "AI tänker…" : "Förklara med AI"}
            </button>
            {explanation && <p className="whitespace-pre-wrap text-sm text-slate-700">{explanation}</p>}
          </div>
        )}
      </aside>
    </div>
  );
}

function Legend({ stops, unit }: { stops: ColorStop[]; unit: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-slate-600">
      {stops.map(([v, c]) => (
        <span key={v} className="flex items-center gap-1">
          <span className="inline-block h-3 w-5 rounded-sm ring-1 ring-slate-200" style={{ background: c }} />
          {v}
        </span>
      ))}
      <span>{unit}</span>
    </div>
  );
}
