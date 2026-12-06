"use client";

import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cellLabel } from "@/lib/grid";
import { createClient } from "@/lib/supabase/client";
import { GROUPS, PROFILE_LEVELS, VAR_BY_KEY, VARIABLES, compass, fmt } from "@/lib/variables";

export type Snapshot = { cell_id: number; vars: Record<string, number>; score: number | null; reasons: string[] | null };

type SeriesRow = { valid_time: string; vars: Record<string, number>; score: number | null };

type Tab = "nu" | "profil" | "tid";

export default function CellPanel({
  cellId,
  time,
  snapshot,
  rain30,
}: {
  cellId: number | null;
  time: string | null;
  snapshot: Snapshot | null;
  rain30: number | null;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [tab, setTab] = useState<Tab>("nu");
  const [series, setSeries] = useState<SeriesRow[]>([]);
  const [seriesVar, setSeriesVar] = useState("score");
  const [explanation, setExplanation] = useState<string | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);

  useEffect(() => {
    setExplanation(null);
    if (cellId == null) return;
    supabase.rpc("forecast_cell", { p_cell: cellId }).then(({ data }) => setSeries((data ?? []) as SeriesRow[]));
  }, [supabase, cellId]);

  if (cellId == null) {
    return (
      <aside className="rounded-lg bg-white p-4 text-sm text-slate-600 ring-1 ring-slate-200">
        Tryck på en ruta i kartan för att se alla variabler, lodprofil, tidsserie och AI-bedömning.
      </aside>
    );
  }

  const v = snapshot?.vars ?? {};

  async function explain() {
    if (!time || cellId == null) return;
    setLoadingAi(true);
    setExplanation(null);
    try {
      const res = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cellId, validTime: time }),
      });
      const json = await res.json();
      setExplanation(json.text ?? json.error ?? "Inget svar.");
    } catch {
      setExplanation("Kunde inte nå AI-tjänsten.");
    } finally {
      setLoadingAi(false);
    }
  }

  const chartData = series.map((r) => ({
    t: new Date(r.valid_time).toLocaleString("sv-SE", { timeZone: "UTC", day: "numeric", hour: "2-digit" }),
    value: seriesVar === "score" ? r.score : r.vars[seriesVar] ?? null,
  }));
  const seriesDef = VAR_BY_KEY[seriesVar];

  return (
    <aside className="space-y-3 rounded-lg bg-white p-4 ring-1 ring-slate-200">
      <div>
        <h2 className="font-semibold">{cellLabel(cellId)}</h2>
        <div className="mt-1 flex items-baseline gap-3 text-sm">
          <span className="text-2xl font-semibold">{snapshot?.score ?? "–"}</span>
          <span className="text-slate-500">/100 seedbarhet</span>
          <span className="ml-auto text-slate-500">Regn 30 d: {rain30 != null ? `${Math.round(rain30)} mm` : "–"}</span>
        </div>
        {snapshot?.reasons && (
          <ul className="mt-2 list-disc pl-4 text-xs text-slate-600">
            {snapshot.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex gap-1 rounded-md bg-slate-100 p-1 text-sm">
        {(["nu", "profil", "tid"] as Tab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`flex-1 rounded px-2 py-1 ${tab === t ? "bg-white shadow-sm" : "text-slate-600"}`}>
            {t === "nu" ? "Alla värden" : t === "profil" ? "Lodprofil" : "Tidsserie"}
          </button>
        ))}
      </div>

      {tab === "nu" && (
        <div className="max-h-[50vh] space-y-3 overflow-y-auto pr-1 text-sm">
          {GROUPS.filter((g) => g !== "Seedning").map((g) => {
            const rows = VARIABLES.filter((d) => d.group === g && d.key in v);
            if (rows.length === 0) return null;
            return (
              <div key={g}>
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</div>
                <table className="w-full">
                  <tbody>
                    {rows.map((d) => (
                      <tr key={d.key} className="border-b border-slate-100" title={d.hint}>
                        <td className="py-1 pr-2 text-slate-600">{d.label}</td>
                        <td className="py-1 text-right font-medium">
                          {fmt(v[d.key], d)}
                          {g === "Vind" && d.key.startsWith("wind_speed_") && (
                            <span className="ml-1 text-xs text-slate-500">{compass(v[d.key.replace("speed", "direction")])}</span>
                          )}
                          {d.key === "d_steering_wind" && <span className="ml-1 text-xs text-slate-500">{compass(v.d_steering_dir)}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      )}

      {tab === "profil" && (
        <div className="overflow-x-auto text-sm">
          <table className="w-full text-right">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="text-left">Nivå</th>
                <th>Höjd</th>
                <th>Temp</th>
                <th>Daggp.</th>
                <th>RH</th>
                <th>Vind</th>
              </tr>
            </thead>
            <tbody>
              {PROFILE_LEVELS.map((p) => (
                <tr key={p} className="border-b border-slate-100">
                  <td className="py-1 text-left font-medium">{p} hPa</td>
                  <td>{fmt(v[`geopotential_height_${p}hPa`], { key: "", label: "", unit: "m", group: "", stops: [], digits: 0 })}</td>
                  <td>{fmt(v[`temperature_${p}hPa`], { key: "", label: "", unit: "°", group: "", stops: [], digits: 1 })}</td>
                  <td>{fmt(v[`dew_point_${p}hPa`], { key: "", label: "", unit: "°", group: "", stops: [], digits: 1 })}</td>
                  <td>{fmt(v[`relative_humidity_${p}hPa`], { key: "", label: "", unit: "%", group: "", stops: [], digits: 0 })}</td>
                  <td>
                    {fmt(v[`wind_speed_${p}hPa`], { key: "", label: "", unit: "m/s", group: "", stops: [], digits: 0 })}{" "}
                    <span className="text-xs text-slate-500">{compass(v[`wind_direction_${p}hPa`])}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500">
            Molnbas ~{fmt(v.d_cloud_base_m, VAR_BY_KEY.d_cloud_base_m)} ({fmt(v.d_cloud_base_temp, VAR_BY_KEY.d_cloud_base_temp)}),
            nollgradersgräns {fmt(v.freezing_level_height, VAR_BY_KEY.freezing_level_height)}, varmt molndjup{" "}
            {fmt(v.d_warm_cloud_depth_m, VAR_BY_KEY.d_warm_cloud_depth_m)}.
          </p>
        </div>
      )}

      {tab === "tid" && (
        <div className="space-y-2">
          <select value={seriesVar} onChange={(e) => setSeriesVar(e.target.value)} className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
            {VARIABLES.map((d) => (
              <option key={d.key} value={d.key}>
                {d.group}: {d.label}
              </option>
            ))}
          </select>
          <div className="h-48">
            <ResponsiveContainer>
              <LineChart data={chartData} margin={{ top: 5, right: 5, bottom: 0, left: -20 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="t" tick={{ fontSize: 10 }} interval={11} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip formatter={(val) => [fmt(val, seriesDef), seriesDef?.label ?? ""]} />
                <Line type="monotone" dataKey="value" stroke="#0369a1" dot={false} strokeWidth={2} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-slate-500">Prognos {series.length} timmar framåt (UTC).</p>
        </div>
      )}

      <button onClick={explain} disabled={loadingAi || !time} className="w-full rounded-md bg-sky-800 px-3 py-2 text-sm text-white disabled:opacity-50">
        {loadingAi ? "Grok analyserar…" : "AI-bedömning (Grok)"}
      </button>
      {explanation && <p className="whitespace-pre-wrap text-sm text-slate-700">{explanation}</p>}
    </aside>
  );
}
