-- CloudMeter – grundschema
-- Kör i Supabase SQL Editor (eller via supabase db push) före 0002_seed_grid.sql.

-- Rutnät över Somalia. Varje cell är size_deg × size_deg grader, lat/lon är cellens mittpunkt.
create table if not exists public.grid_cells (
  id integer primary key,
  lat double precision not null,
  lon double precision not null,
  size_deg real not null default 0.5,
  land_frac real not null default 1
);

-- Dagligt regn per cell (medelvärde av CHIRPS-pixlar i cellen), mm/dygn.
create table if not exists public.rainfall_daily (
  cell_id integer not null references public.grid_cells(id) on delete cascade,
  day date not null,
  mm real not null,
  source text not null default 'chirps',
  primary key (cell_id, day, source)
);
create index if not exists rainfall_daily_day_idx on public.rainfall_daily (day);

-- Månatligt regn per cell, mm/månad. Används för baslinjer och säsongsutvärdering.
create table if not exists public.rainfall_monthly (
  cell_id integer not null references public.grid_cells(id) on delete cascade,
  month date not null, -- första dagen i månaden
  mm real not null,
  source text not null default 'chirps',
  primary key (cell_id, month, source)
);
create index if not exists rainfall_monthly_month_idx on public.rainfall_monthly (month);

-- Prognos per timme och cell (Open-Meteo / GFS m.fl.).
create table if not exists public.forecast_hourly (
  cell_id integer not null references public.grid_cells(id) on delete cascade,
  valid_time timestamptz not null,
  run_time timestamptz not null default now(),
  wind_10m real,          -- m/s
  wind_850 real,          -- m/s
  rh_850 real,            -- %
  rh_700 real,            -- %
  temp_850 real,          -- °C
  cloud_cover_low real,   -- %
  cloud_cover_mid real,   -- %
  cape real,              -- J/kg
  precip_mm real,         -- mm/h
  primary key (cell_id, valid_time)
);
create index if not exists forecast_hourly_time_idx on public.forecast_hourly (valid_time);

-- Seedbarhetspoäng 0–100 per cell och timme, med förklaringar.
create table if not exists public.seedability (
  cell_id integer not null references public.grid_cells(id) on delete cascade,
  valid_time timestamptz not null,
  score smallint not null check (score between 0 and 100),
  reasons jsonb not null default '[]'::jsonb,
  computed_at timestamptz not null default now(),
  primary key (cell_id, valid_time)
);
create index if not exists seedability_time_idx on public.seedability (valid_time);

-- Par av målområde och kontrollområde (uppsättningar av rutnätsceller).
create table if not exists public.region_pairs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  target_cells integer[] not null,
  control_cells integer[] not null,
  baseline_start_year integer not null default 1991,
  baseline_end_year integer not null default 2020,
  bonus_threshold_pct real not null default 10,
  notes text,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  constraint region_pairs_cells_nonempty check (
    cardinality(target_cells) > 0 and cardinality(control_cells) > 0
  )
);

-- Seedningsuppdrag. Workern föreslår; en människa godkänner eller avslår.
-- En slumpad andel blir 'control_hold': seedbara tillfällen som medvetet inte seedas.
create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  cell_id integer not null references public.grid_cells(id),
  planned_time timestamptz not null,
  score smallint not null,
  reasons jsonb not null default '[]'::jsonb,
  status text not null default 'proposed'
    check (status in ('proposed', 'approved', 'rejected', 'control_hold', 'flown', 'cancelled')),
  randomized_control boolean not null default false,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  unique (cell_id, planned_time)
);
create index if not exists missions_time_idx on public.missions (planned_time);

-- Logg över workerkörningar (för statussida och felsökning).
create table if not exists public.ingest_runs (
  id bigserial primary key,
  job text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  rows_written integer,
  message text
);

-- ---------- Row Level Security ----------
-- Väder- och regndata är öppen läsning. Skrivning sker bara från workers (service role, som går förbi RLS).
alter table public.grid_cells enable row level security;
alter table public.rainfall_daily enable row level security;
alter table public.rainfall_monthly enable row level security;
alter table public.forecast_hourly enable row level security;
alter table public.seedability enable row level security;
alter table public.region_pairs enable row level security;
alter table public.missions enable row level security;
alter table public.ingest_runs enable row level security;

create policy "public read grid" on public.grid_cells for select using (true);
create policy "public read rainfall_daily" on public.rainfall_daily for select using (true);
create policy "public read rainfall_monthly" on public.rainfall_monthly for select using (true);
create policy "public read forecast" on public.forecast_hourly for select using (true);
create policy "public read seedability" on public.seedability for select using (true);
create policy "public read ingest_runs" on public.ingest_runs for select using (true);

-- Regionpar: alla inloggade läser, skaparen ändrar/tar bort sina egna.
create policy "auth read region_pairs" on public.region_pairs
  for select to authenticated using (true);
create policy "auth insert region_pairs" on public.region_pairs
  for insert to authenticated with check (created_by = auth.uid());
create policy "owner update region_pairs" on public.region_pairs
  for update to authenticated using (created_by = auth.uid());
create policy "owner delete region_pairs" on public.region_pairs
  for delete to authenticated using (created_by = auth.uid());

-- Uppdrag: inloggade läser och beslutar. Slumpade kontrolltillfällen får inte ändras.
create policy "auth read missions" on public.missions
  for select to authenticated using (true);
create policy "auth decide missions" on public.missions
  for update to authenticated
  using (randomized_control = false)
  with check (randomized_control = false);

-- ---------- Hjälpfunktioner ----------
-- Senaste N dagars regnsumma per cell.
create or replace function public.rain_last_days(days integer default 30)
returns table (cell_id integer, mm real, last_day date)
language sql stable set search_path = public as $$
  select r.cell_id, sum(r.mm)::real, max(r.day)
  from public.rainfall_daily r
  where r.day > (select max(day) from public.rainfall_daily) - days
  group by r.cell_id;
$$;

-- Säsongssummor (mm) per år för en uppsättning celler. Säsong = lista av månader (1–12).
create or replace function public.season_totals(cells integer[], months integer[])
returns table (year integer, mm real, n_months integer)
language sql stable set search_path = public as $$
  select extract(year from m.month)::int as year,
         sum(m.mm)::real / greatest(count(distinct m.cell_id), 1) as mm,
         count(distinct m.month)::int as n_months
  from public.rainfall_monthly m
  where m.cell_id = any(cells)
    and extract(month from m.month)::int = any(months)
  group by 1
  order by 1;
$$;
