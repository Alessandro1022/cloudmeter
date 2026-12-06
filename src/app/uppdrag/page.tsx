import Link from "next/link";
import { cellLabel } from "@/lib/grid";
import { createClient } from "@/lib/supabase/server";
import { decide } from "./actions";

export const dynamic = "force-dynamic";

type Mission = {
  id: string;
  cell_id: number;
  planned_time: string;
  score: number;
  reasons: string[];
  status: string;
  randomized_control: boolean;
};

const STATUS: Record<string, { label: string; cls: string }> = {
  proposed: { label: "Förslag", cls: "bg-sky-100 text-sky-900" },
  approved: { label: "Godkänt", cls: "bg-green-100 text-green-900" },
  rejected: { label: "Avslaget", cls: "bg-slate-100 text-slate-600" },
  control_hold: { label: "Slumpad kontroll", cls: "bg-amber-100 text-amber-900" },
  flown: { label: "Genomfört", cls: "bg-emerald-200 text-emerald-950" },
  cancelled: { label: "Inställt", cls: "bg-slate-100 text-slate-600" },
};

export default async function MissionsPage() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) {
    return (
      <p className="text-sm">
        <Link href="/login" className="text-sky-800 underline">Logga in</Link> för att se och besluta om uppdrag.
      </p>
    );
  }
  const since = new Date(Date.now() - 14 * 864e5).toISOString();
  const { data } = await supabase
    .from("missions")
    .select("id, cell_id, planned_time, score, reasons, status, randomized_control")
    .gte("planned_time", since)
    .order("planned_time", { ascending: true })
    .limit(300);
  const missions = (data ?? []) as Mission[];
  const counts = missions.reduce<Record<string, number>>((m, x) => ((m[x.status] = (m[x.status] ?? 0) + 1), m), {});

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Uppdrag</h1>
        <p className="text-sm text-slate-600">
          Workern föreslår de bästa tillfällena. Ungefär 30 % slumpas till kontroll och seedas inte – det är de som gör
          utvärderingen trovärdig, och de kan inte ändras.
        </p>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {Object.entries(STATUS).map(([k, s]) => (
          <span key={k} className={`rounded-full px-2 py-1 ${s.cls}`}>{s.label}: {counts[k] ?? 0}</span>
        ))}
      </div>
      {missions.length === 0 && <p className="text-sm text-slate-500">Inga uppdrag de senaste 14 dagarna eller framåt.</p>}
      <ul className="space-y-2">
        {missions.map((m) => {
          const s = STATUS[m.status] ?? STATUS.proposed;
          return (
            <li key={m.id} className="rounded-lg bg-white p-3 text-sm ring-1 ring-slate-200">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{cellLabel(m.cell_id)}</span>
                <span className="text-slate-500">
                  {new Date(m.planned_time).toLocaleString("sv-SE", { timeZone: "UTC", dateStyle: "short", timeStyle: "short" })} UTC
                </span>
                <span className="font-semibold">{m.score}/100</span>
                <span className={`ml-auto rounded-full px-2 py-0.5 text-xs ${s.cls}`}>{s.label}</span>
              </div>
              <p className="mt-1 text-xs text-slate-600">{m.reasons.join(" · ")}</p>
              {!m.randomized_control && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.status === "proposed" && (
                    <>
                      <Action id={m.id} status="approved" label="Godkänn" primary />
                      <Action id={m.id} status="rejected" label="Avslå" />
                    </>
                  )}
                  {m.status === "approved" && (
                    <>
                      <Action id={m.id} status="flown" label="Markera genomfört" primary />
                      <Action id={m.id} status="cancelled" label="Ställ in" />
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Action({ id, status, label, primary }: { id: string; status: string; label: string; primary?: boolean }) {
  return (
    <form action={decide}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <button className={`rounded-md px-3 py-1.5 text-xs ${primary ? "bg-sky-800 text-white" : "bg-white ring-1 ring-slate-300"}`}>{label}</button>
    </form>
  );
}
