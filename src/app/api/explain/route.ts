import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import { cellLabel } from "@/lib/grid";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "GEMINI_API_KEY saknas i miljövariablerna." }, { status: 503 });

  const { cellId, validTime } = (await request.json()) as { cellId?: number; validTime?: string };
  if (typeof cellId !== "number" || !validTime) return NextResponse.json({ error: "cellId och validTime krävs." }, { status: 400 });

  const supabase = await createClient();
  const [{ data: seed }, { data: fc }, { data: rain }] = await Promise.all([
    supabase.from("seedability").select("score, reasons").eq("cell_id", cellId).eq("valid_time", validTime).maybeSingle(),
    supabase.from("forecast_hourly").select("*").eq("cell_id", cellId).eq("valid_time", validTime).maybeSingle(),
    supabase.rpc("rain_last_days", { days: 30 }),
  ]);
  if (!seed || !fc) return NextResponse.json({ error: "Ingen prognos för den här rutan och tiden." }, { status: 404 });
  const rain30 = (rain ?? []).find((r: { cell_id: number }) => r.cell_id === cellId);

  const prompt = `Du är meteorolog och rådgivare för ett molnsåddsprojekt i Somalia. Förklara kort (max 6 meningar, svenska, enkel ton)
om det är värt att seeda moln i ${cellLabel(cellId)} vid ${validTime} UTC, och varför. Var ärlig om osäkerheten:
effekten av hygroskopisk seedning är omdiskuterad och liten i maritima moln. Hitta inte på siffror utöver dessa.

Seedbarhetspoäng: ${seed.score}/100
Regelmotorns skäl: ${(seed.reasons as string[]).join("; ")}
Prognos: vind 850 hPa ${fc.wind_850} m/s, vind 10 m ${fc.wind_10m} m/s, RH 850 ${fc.rh_850} %, RH 700 ${fc.rh_700} %,
CAPE ${fc.cape} J/kg, molnighet låg ${fc.cloud_cover_low} %, mellan ${fc.cloud_cover_mid} %, nederbörd ${fc.precip_mm} mm/h.
Regn senaste 30 dagarna: ${rain30 ? `${Math.round(rain30.mm)} mm` : "okänt"}.`;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const res = await ai.models.generateContent({ model: process.env.GEMINI_MODEL ?? "gemini-2.5-flash", contents: prompt });
    return NextResponse.json({ text: res.text ?? "" });
  } catch (err) {
    return NextResponse.json({ error: `AI-fel: ${(err as Error).message}` }, { status: 502 });
  }
}
