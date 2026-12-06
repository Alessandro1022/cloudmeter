# CloudMeter

Beslutsstöd för molnsådd över Afrikas horn: karta över seedbarhet och regn, uppdragsförslag med
slumpade kontrolltillfällen, och utvärdering av målområde mot kontrollområde.

- **Global karta:** NOAA GFS 1° för hela jorden (temperatur, vind på tre höjder, fukt, tryck, moln, nederbörd, CAPE) var tredje timme 72 h framåt. Workern `global` hämtar från NOMADS och lägger kompakta filer i Supabase Storage (bucket `weather`).
- **Webb:** Next.js 15 (App Router) + TypeScript + Tailwind, MapLibre-karta, Supabase (auth + databas), Grok (xAI) för AI-förklaringar.
- **Workers:** Python som körs i GitHub Actions (ingen egen server). Hämtar prognos från Open-Meteo och regn från CHIRPS och skriver till Supabase.
- **Rutnät:** 437 celler à 1° (~110 km) över hela Afrikas horn, 33–52°Ö och 5°S–18°N, inklusive hav (landandel per cell från Natural Earth). Uppdragsförslag görs bara för celler med minst 30 % land.

## Kom igång (allt via webben)

### 1. Supabase
1. Skapa ett projekt på supabase.com.
2. SQL Editor → kör filerna i `supabase/migrations/` i nummerordning.
3. Authentication → Sign In / Providers → Email: stäng av **Confirm email**. Inloggning sker med e-post och lösenord.
4. Project Settings → API: kopiera URL, publishable key (anon) och service role key.

### 2. Vercel
Importera repot och lägg till miljövariablerna:

| Variabel | Värde |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase-URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | publishable/anon key |
| `XAI_API_KEY` | från console.x.ai |
| `XAI_MODEL` | valfri, standard `grok-4` |

### 3. GitHub Actions (datainsamling)
Settings → Secrets and variables → Actions → lägg till `SUPABASE_URL` och `SUPABASE_SERVICE_ROLE_KEY`
(och `OPEN_METEO_API_KEY` vid kommersiell drift).

Kör sedan workflowet **Datainsamling** manuellt (Actions → Datainsamling → Run workflow):

1. `forecast` – prognos, seedbarhetspoäng och uppdragsförslag. Körs sedan automatiskt var 6:e timme.
2. `chirps-daily` med args `--days 40` – fyller kartans regnlager. Körs sedan dagligen.
3. `chirps-monthly` med args `--start 1991-01 --end 2026-11` – historik för utvärderingens baslinje
   (~430 filer, tar en stund). Körs sedan månadsvis.

## Så fungerar det

**Prognosdata** – `workers/cloudmeter_workers/forecast.py` hämtar över 40 variabler från GFS (Open-Meteo, `/v1/gfs`):
vind, temperatur, fukt och geopotentialhöjd på 925/850/700/500 hPa, molnighet i alla skikt, CAPE, lifted index, CIN,
nollgradersgräns, gränsskikt, vattenånga i luftpelaren, sikt, byvind och nederbördssannolikhet. Variabler som
API:t inte känner till hoppas över automatiskt. Workern räknar också fram molnbas och dess temperatur, varmt
molndjup, vindskjuvning och styrvind 850–500 hPa, K-index, total totals och temperaturavtagande.

**Seedbarhetspoäng (0–100)** – `workers/cloudmeter_workers/seedability.py`. Väger fukt 850–700 hPa, CAPE,
lifted index, CIN, molnmängd, molnbasens temperatur, varmt molndjup, styrvind och vindskjuvning, och sänker
poängen utanför Gu (apr–jun) och Deyr (okt–dec). Under 20 % moln blir poängen max 10. Vikterna är startvärden
som ska kalibreras mot utfallet.

**Uppdrag** – bästa tillfället per cell och dygn med poäng ≥ 60 föreslås. 30 % slumpas direkt till
*kontroll* och seedas inte. Slumpningen sker innan någon ser förslaget och kan inte ändras i appen
(skyddas även av RLS). Det är det som gör utvärderingen trovärdig.

**Utvärdering** – dubbelkvot: `(mål/kontroll i år) / (mål/kontroll under baslinjen)`. Sidan visar även
den naturliga variationen och hur ofta bonusgränsen hade nåtts helt utan seedning.

## Datakällor och villkor
- **CHIRPS** (UCSB Climate Hazards Center) – fri data. URL-mallarna ligger i `workers/cloudmeter_workers/config.py`
  och kan ändras med miljövariabler om CHC flyttar filerna (t.ex. till CHIRPS v3).
- **Open-Meteo** – gratis för icke-kommersiell användning. Vid betald drift: skaffa API-nyckel och sätt
  `OPEN_METEO_URL=https://customer-api.open-meteo.com/v1/forecast`.
- **Natural Earth** – landsgränser, public domain.
- **Kartbakgrund** – © OpenStreetMap-bidragsgivare (tile.openstreetmap.org – byt till en betald tjänst som MapTiler vid större trafik).

## Utveckling
```bash
npm install && npm run dev                  # webben
cd workers && pip install -r requirements.txt && python -m pytest -q
```
