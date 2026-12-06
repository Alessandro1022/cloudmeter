-- Alla prognosvariabler och härledda mått lagras i forecast_hourly.vars (jsonb).
alter table public.forecast_hourly add column if not exists vars jsonb not null default '{}'::jsonb;

-- Tillgängliga prognostider (från en timme bakåt och framåt).
create or replace function public.forecast_times()
returns table (valid_time timestamptz)
language sql stable set search_path = public as $$
  select distinct f.valid_time from public.forecast_hourly f
  where f.valid_time >= now() - interval '1 hour'
  order by 1;
$$;

-- Alla variabler + seedbarhet för alla celler vid en tidpunkt.
create or replace function public.forecast_snapshot(p_time timestamptz)
returns table (cell_id integer, vars jsonb, score smallint, reasons jsonb)
language sql stable set search_path = public as $$
  select f.cell_id, f.vars, s.score, s.reasons
  from public.forecast_hourly f
  left join public.seedability s on s.cell_id = f.cell_id and s.valid_time = f.valid_time
  where f.valid_time = p_time;
$$;

-- Tidsserie för en cell.
create or replace function public.forecast_cell(p_cell integer)
returns table (valid_time timestamptz, vars jsonb, score smallint, reasons jsonb)
language sql stable set search_path = public as $$
  select f.valid_time, f.vars, s.score, s.reasons
  from public.forecast_hourly f
  left join public.seedability s on s.cell_id = f.cell_id and s.valid_time = f.valid_time
  where f.cell_id = p_cell and f.valid_time >= now() - interval '1 hour'
  order by f.valid_time;
$$;
