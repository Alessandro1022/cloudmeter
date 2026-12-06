import Link from "next/link";
import { notFound } from "next/navigation";
import EffectChart from "@/components/EffectChart";
import PairMap from "@/components/PairMap";
import { evaluate, SEASONS, type SeasonKey, type YearTotal } from "@/lib/evaluation";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PairPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: pair } = await supabase.from("region_pairs").select("*").eq("id", id).maybeSingle();
  if (!pair) notFound();

  const seasons = await Promise.all(
    (Object.keys(SEASONS) as SeasonKey[]).map(async (key) => {
      const months = SEASONS[key].months;
      const [t, c] = await Promise.all([
        supabase.rpc("season_totals", { cells: pair.target_cells, months }),
        supabase.rpc("season_totals", { cells: pair.control_cells, months }),
      ]);
      const ev = evaluate(
        (t.data ?? []) as YearTotal[],
        (c.data ?? []) as YearTotal[],
        months.length,
        pair.baseline_start_year,
        pair.baseline_end_year,
        pair.bonus_threshold_pct,
      );
      return { key, ...SEASONS[key], ev };
    }),
  );

  return (
    <div className="space-y-5">
      <div>
        <Link href="/utvardering" className="text-sm text-sky-800">← Alla områdespar</Link>
        <h1 className="text-xl font-semibold">{pair.name}</h1>
        <p className="text-sm text-slate-600">
          Baslinje {pair.baseline_start_year}–{pair.baseline_end_year} · bonusgräns {pair.bonus_threshold_pct} % ·{" "}
          <span className="text-red-700">mål</span> {pair.target_cells.length} celler ·{" "}
          <span className="text-blue-700">kontroll</span> {pair.control_cells.length} celler
        </p>
      </div>
      <PairMap target={pair.target_cells} control={pair.control_cells} />

      {seasons.map(({ key, name, ev }) => {
        const latest = [...ev.years].reverse().find((y) => !y.inBaseline) ?? ev.years.at(-1);
        const hit = latest && latest.effectPct >= pair.bonus_threshold_pct;
        return (
          <section key={key} className="space-y-3 rounded-lg bg-white p-4 ring-1 ring-slate-200">
            <h2 className="font-semibold">{name}</h2>
            {ev.years.length === 0 || ev.baselineRatio == null ? (
              <p className="text-sm text-slate-500">
                Ingen månadsdata ännu. Kör workern &quot;chirps-monthly&quot; med --start {pair.baseline_start_year}-01.
              </p>
            ) : (
              <>
                <div className="grid gap-3 text-sm sm:grid-cols-3">
                  <Stat label={`Senaste säsong (${latest?.year})`} value={`${latest!.effectPct >= 0 ? "+" : ""}${latest!.effectPct.toFixed(1)} %`} note={hit ? "Över bonusgränsen" : "Under bonusgränsen"} />
                  <Stat label="Naturlig variation (1 sd)" value={ev.naturalSdPct != null ? `±${ev.naturalSdPct.toFixed(1)} %` : "–"} note={`${ev.baselineYears} baslinjeår`} />
                  <Stat
                    label={`Baslinjeår över ${pair.bonus_threshold_pct} % utan seedning`}
                    value={ev.naturalExceedShare != null ? `${Math.round(ev.naturalExceedShare * 100)} %` : "–"}
                    note="Så ofta bonusen hade utlösts av slumpen"
                  />
                </div>
                <EffectChart years={ev.years} threshold={pair.bonus_threshold_pct} />
                <p className="text-xs text-slate-500">
                  Grå staplar = baslinjeår, blå = år efter baslinjen. Ett enskilt år bevisar inget: jämför med den naturliga
                  variationen och utvärdera över flera säsonger.
                </p>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-md bg-slate-50 p-3">
      <div className="text-slate-500">{label}</div>
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-xs text-slate-500">{note}</div>
    </div>
  );
}
