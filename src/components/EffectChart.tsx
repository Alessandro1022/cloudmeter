"use client";

import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { YearResult } from "@/lib/evaluation";

export default function EffectChart({ years, threshold }: { years: YearResult[]; threshold: number }) {
  const data = years.map((y) => ({ year: y.year, effect: Number(y.effectPct.toFixed(1)), inBaseline: y.inBaseline }));
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="year" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} unit="%" />
          <Tooltip formatter={(v) => [`${v} %`, "Mål mot kontroll"]} />
          <ReferenceLine y={0} stroke="#475569" />
          <ReferenceLine y={threshold} stroke="#dc2626" strokeDasharray="4 4" label={{ value: `bonusgräns ${threshold} %`, fontSize: 11, fill: "#dc2626", position: "insideTopLeft" }} />
          <Bar dataKey="effect">
            {data.map((d) => (
              <Cell key={d.year} fill={d.inBaseline ? "#94a3b8" : "#0369a1"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
