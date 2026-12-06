/**
 * Utvärdering mål mot kontroll med dubbelkvot ("double ratio"), standardmåttet vid utvärdering
 * av molnsådd:
 *
 *   DR = (T_år / K_år) / (ΣT_baslinje / ΣK_baslinje)
 *
 * T = regn i målområdet, K = regn i kontrollområdet under säsongen. Effekt = (DR − 1) × 100 %.
 * Samma mått räknat på varje baslinjeår visar hur stor den naturliga variationen är, alltså hur
 * ofta målområdet "vinner" lika mycket helt utan seedning.
 */

export type SeasonKey = "gu" | "deyr";

export const SEASONS: Record<SeasonKey, { name: string; months: number[] }> = {
  gu: { name: "Gu (apr–jun)", months: [4, 5, 6] },
  deyr: { name: "Deyr (okt–dec)", months: [10, 11, 12] },
};

export type YearTotal = { year: number; mm: number; n_months: number };

export type YearResult = {
  year: number;
  target: number;
  control: number;
  ratio: number;
  effectPct: number;
  inBaseline: boolean;
};

export type Evaluation = {
  baselineRatio: number | null;
  baselineYears: number;
  years: YearResult[];
  /** Andel baslinjeår där effekten ändå var ≥ tröskeln, dvs. naturlig "vinst" utan seedning. */
  naturalExceedShare: number | null;
  /** Standardavvikelse för effekten (%) under baslinjeåren. */
  naturalSdPct: number | null;
};

export function evaluate(
  target: YearTotal[],
  control: YearTotal[],
  monthsInSeason: number,
  baselineStart: number,
  baselineEnd: number,
  thresholdPct: number,
): Evaluation {
  const c = new Map(control.filter((r) => r.n_months === monthsInSeason).map((r) => [r.year, r.mm]));
  const paired = target
    .filter((r) => r.n_months === monthsInSeason && c.has(r.year) && (c.get(r.year) ?? 0) > 0)
    .map((r) => ({ year: r.year, target: r.mm, control: c.get(r.year)! }));

  const base = paired.filter((p) => p.year >= baselineStart && p.year <= baselineEnd);
  const sumT = base.reduce((s, p) => s + p.target, 0);
  const sumC = base.reduce((s, p) => s + p.control, 0);
  const baselineRatio = base.length > 0 && sumC > 0 ? sumT / sumC : null;

  const years: YearResult[] = paired.map((p) => {
    const ratio = p.target / p.control;
    const effectPct = baselineRatio ? (ratio / baselineRatio - 1) * 100 : NaN;
    return { ...p, ratio, effectPct, inBaseline: p.year >= baselineStart && p.year <= baselineEnd };
  });

  const baseEffects = years.filter((y) => y.inBaseline && Number.isFinite(y.effectPct)).map((y) => y.effectPct);
  const naturalExceedShare =
    baseEffects.length > 0 ? baseEffects.filter((e) => e >= thresholdPct).length / baseEffects.length : null;
  const mean = baseEffects.reduce((s, e) => s + e, 0) / (baseEffects.length || 1);
  const naturalSdPct =
    baseEffects.length > 1
      ? Math.sqrt(baseEffects.reduce((s, e) => s + (e - mean) ** 2, 0) / (baseEffects.length - 1))
      : null;

  return { baselineRatio, baselineYears: base.length, years, naturalExceedShare, naturalSdPct };
}
