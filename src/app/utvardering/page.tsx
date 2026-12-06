import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function EvaluationList() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) {
    return (
      <p className="text-sm">
        <Link href="/login" className="text-sky-800 underline">Logga in</Link> för att skapa och se utvärderingar.
      </p>
    );
  }
  const { data } = await supabase
    .from("region_pairs")
    .select("id, name, target_cells, control_cells, created_at")
    .order("created_at", { ascending: false });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-xl font-semibold">Utvärdering: mål mot kontroll</h1>
          <p className="text-sm text-slate-600">
            Jämför säsongsregnet i ett målområde med ett närliggande kontrollområde, mot deras historiska förhållande.
          </p>
        </div>
        <Link href="/utvardering/ny" className="ml-auto rounded-md bg-sky-800 px-3 py-2 text-sm text-white">Nytt områdespar</Link>
      </div>
      {(data ?? []).length === 0 ? (
        <p className="text-sm text-slate-500">Inga områdespar ännu.</p>
      ) : (
        <ul className="space-y-2">
          {data!.map((p) => (
            <li key={p.id}>
              <Link href={`/utvardering/${p.id}`} className="block rounded-lg bg-white p-3 text-sm ring-1 ring-slate-200 hover:ring-sky-400">
                <span className="font-medium">{p.name}</span>
                <span className="ml-2 text-slate-500">
                  {p.target_cells.length} målceller · {p.control_cells.length} kontrollceller
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
