"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

const MapView = dynamic(() => import("@/components/MapView"), { ssr: false });

const TARGET = "#dc2626";
const CONTROL = "#2563eb";

export default function NewPair() {
  const router = useRouter();
  const [mode, setMode] = useState<"target" | "control">("target");
  const [target, setTarget] = useState<number[]>([]);
  const [control, setControl] = useState<number[]>([]);
  const [name, setName] = useState("");
  const [start, setStart] = useState(1991);
  const [end, setEnd] = useState(2020);
  const [threshold, setThreshold] = useState(10);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function toggle(id: number) {
    const [list, setList, other, setOther] =
      mode === "target" ? [target, setTarget, control, setControl] : [control, setControl, target, setTarget];
    setOther(other.filter((x) => x !== id));
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  }

  async function save() {
    setError("");
    if (!name || target.length === 0 || control.length === 0) {
      setError("Ange namn och välj minst en cell i både mål- och kontrollområdet.");
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("region_pairs")
      .insert({
        name,
        target_cells: target,
        control_cells: control,
        baseline_start_year: start,
        baseline_end_year: end,
        bonus_threshold_pct: threshold,
      })
      .select("id")
      .single();
    setSaving(false);
    if (error) setError(error.message);
    else router.push(`/utvardering/${data.id}`);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Nytt områdespar</h1>
      <p className="text-sm text-slate-600">
        Välj målområde (rött) och kontrollområde (blått). Kontrollen bör ligga nära, ha liknande klimat och inte ligga
        direkt nedvinds från målet.
      </p>
      <div className="flex gap-2">
        <button onClick={() => setMode("target")} className={`rounded-full px-3 py-1.5 text-sm ${mode === "target" ? "bg-red-600 text-white" : "bg-white ring-1 ring-slate-200"}`}>
          Målområde ({target.length})
        </button>
        <button onClick={() => setMode("control")} className={`rounded-full px-3 py-1.5 text-sm ${mode === "control" ? "bg-blue-600 text-white" : "bg-white ring-1 ring-slate-200"}`}>
          Kontrollområde ({control.length})
        </button>
      </div>
      <MapView highlight={[{ ids: target, color: TARGET }, { ids: control, color: CONTROL }]} onCellClick={toggle} />
      <div className="grid gap-3 rounded-lg bg-white p-4 text-sm ring-1 ring-slate-200 sm:grid-cols-2">
        <label className="space-y-1 sm:col-span-2">
          <span className="text-slate-600">Namn</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="t.ex. Bay (mål) mot Bakool (kontroll)" className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <label className="space-y-1">
          <span className="text-slate-600">Baslinje från år</span>
          <input type="number" value={start} onChange={(e) => setStart(Number(e.target.value))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <label className="space-y-1">
          <span className="text-slate-600">Baslinje till år</span>
          <input type="number" value={end} onChange={(e) => setEnd(Number(e.target.value))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <label className="space-y-1">
          <span className="text-slate-600">Bonusgräns (%)</span>
          <input type="number" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <div className="flex items-end">
          <button onClick={save} disabled={saving} className="w-full rounded-md bg-sky-800 px-3 py-2 text-white disabled:opacity-50">
            {saving ? "Sparar…" : "Spara områdespar"}
          </button>
        </div>
        {error && <p className="text-red-700 sm:col-span-2">{error}</p>}
      </div>
    </div>
  );
}
