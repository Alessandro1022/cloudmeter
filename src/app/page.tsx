import Dashboard, { type RainRow, type SeedRow } from "@/components/Dashboard";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function hourIso(offsetHours: number) {
  const d = new Date();
  d.setUTCMinutes(0, 0, 0);
  d.setUTCHours(d.getUTCHours() + offsetHours);
  return d.toISOString();
}

export default async function Home() {
  const supabase = await createClient();
  const times = [hourIso(0), hourIso(24), hourIso(48)];

  const [seedRes, rainRes, runsRes] = await Promise.all([
    supabase.from("seedability").select("cell_id, valid_time, score, reasons").in("valid_time", times).range(0, 2999),
    supabase.rpc("rain_last_days", { days: 30 }),
    supabase.from("ingest_runs").select("job, finished_at, ok, message").order("id", { ascending: false }).limit(6),
  ]);

  // Normalisera tider till samma ISO-format som times[] (Postgres returnerar +00:00).
  const seed: SeedRow[] = (seedRes.data ?? []).map((s) => ({ ...s, valid_time: new Date(s.valid_time).toISOString() }));
  const rain: RainRow[] = rainRes.data ?? [];
  const runs = runsRes.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Seedbarhet och regn – Somalia</h1>
        <p className="text-sm text-slate-600">
          Rutnät 0,5° (~55 km). Seedbarhet från prognos (Open-Meteo), regn från CHIRPS.
        </p>
      </div>
      <Dashboard times={times} seed={seed} rain={rain} />
      <section className="rounded-lg bg-white p-4 text-sm ring-1 ring-slate-200">
        <h2 className="mb-2 font-semibold">Senaste datakörningar</h2>
        {runs.length === 0 ? (
          <p className="text-slate-500">Inga körningar ännu. Starta workflowet &quot;Datainsamling&quot; i GitHub Actions.</p>
        ) : (
          <ul className="space-y-1">
            {runs.map((r, i) => (
              <li key={i} className="flex flex-wrap gap-x-3">
                <span className={r.ok === false ? "text-red-700" : r.ok ? "text-green-700" : "text-slate-500"}>
                  {r.ok === false ? "Fel" : r.ok ? "OK" : "Pågår"}
                </span>
                <span className="font-medium">{r.job}</span>
                <span className="text-slate-500">{r.finished_at ? new Date(r.finished_at).toLocaleString("sv-SE") : ""}</span>
                {r.message && <span className="text-slate-500">{r.message}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
