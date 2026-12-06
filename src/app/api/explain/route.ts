import { NextResponse } from "next/server";
import { GRID_CELLS, cellLabel } from "@/lib/grid";
import { PROFILE_LEVELS, VARIABLES, fmt } from "@/lib/variables";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "XAI_API_KEY saknas i miljövariablerna." }, { status: 503 });

  const { cellId, validTime } = (await request.json()) as { cellId?: number; validTime?: string };
  if (typeof cellId !== "number" || !validTime) return NextResponse.json({ error: "cellId och validTime krävs." }, { status: 400 });

  const supabase = await createClient();
  const [{ data: seed }, { data: fc }, { data: rain }] = await Promise.all([
    supabase.from("seedability").select("score, reasons").eq("cell_id", cellId).eq("valid_time", validTime).maybeSingle(),
    supabase.from("forecast_hourly").select("vars").eq("cell_id", cellId).eq("valid_time", validTime).maybeSingle(),
    supabase.rpc("rain_last_days", { days: 30 }),
  ]);
  if (!seed || !fc) return NextResponse.json({ error: "Ingen prognos för den här rutan och tiden." }, { status: 404 });
  const rain30 = (rain ?? []).find((r: { cell_id: number }) => r.cell_id === cellId);
  const vars = (fc.vars ?? {}) as Record<string, number>;
  const lines = VARIABLES.filter((d) => d.key in vars).map((d) => `${d.group} – ${d.label}: ${fmt(vars[d.key], d)}`);
  for (const p of PROFILE_LEVELS) {
    lines.push(
      `Nivå ${p} hPa: höjd ${vars[`geopotential_height_${p}hPa`] ?? "?"} m, T ${vars[`temperature_${p}hPa`] ?? "?"} °C, ` +
        `daggpunkt ${vars[`dew_point_${p}hPa`] ?? "?"} °C, vind ${vars[`wind_speed_${p}hPa`] ?? "?"} m/s från ${vars[`wind_direction_${p}hPa`] ?? "?"}°`,
    );
  }

  const prompt = `Du är meteorolog och rådgivare för ett molnsåddsprojekt (hygroskopisk seedning med drönare) på Afrikas horn.
Gör en bedömning på svenska av om det är värt att seeda i ${cellLabel(cellId)} vid ${validTime} UTC.
Struktur: 1) Slutsats i en mening (seeda / avvakta / inte seeda). 2) De 3–4 viktigaste faktorerna för och emot, med värden.
3) Risker för flygning (byvind, sikt, åska). 4) Osäkerheter. Max 180 ord.
Var ärlig: effekten av hygroskopisk seedning är omdiskuterad och liten i maritima moln. Använd bara värdena nedan, hitta inte på siffror.

Seedbarhetspoäng (regelmotor): ${seed.score}/100
Regelmotorns skäl: ${(seed.reasons as string[]).join("; ")}
Rutans landandel: ${Math.round((GRID_CELLS.find((c) => c.id === cellId)?.land_frac ?? 0) * 100)} % (seedning görs bara över land).
Regn senaste 30 dagarna (CHIRPS): ${rain30 ? `${Math.round(rain30.mm)} mm` : "okänt"}

Prognos (GFS):
${lines.join("\n")}`;

  try {
    // xAI:s API är OpenAI-kompatibelt.
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.XAI_MODEL ?? "grok-4",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.3,
      }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? `HTTP ${res.status}`);
    return NextResponse.json({ text: json.choices?.[0]?.message?.content ?? "" });
  } catch (err) {
    return NextResponse.json({ error: `AI-fel: ${(err as Error).message}` }, { status: 502 });
  }
}
