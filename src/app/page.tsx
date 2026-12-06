import Dashboard from "@/components/Dashboard";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function Home() {
  const supabase = await createClient();
  const { data: runsData } = await supabase
    .from("ingest_runs")
    .select("job, finished_at, ok, message")
    .order("id", { ascending: false })
    .limit(6);
  const runs = runsData ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Seedbarhet och regn – Afrikas horn</h1>
        <p className="text-sm text-slate-600">
          Somalia, Etiopien, Kenya, Djibouti, Eritrea och omgivande hav, rutnät 1° (~110 km). Över 40 variabler från GFS (vind, temperatur, fukt, moln, instabilitet) på fyra
          tryckhöjder, härledda mått för seedning och regn från CHIRPS.
        </p>
      </div>
      <Dashboard />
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
