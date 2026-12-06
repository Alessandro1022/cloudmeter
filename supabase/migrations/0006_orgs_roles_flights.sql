-- Organisationer, roller, inbjudningar och flyglogg.
-- Roller: viewer (läser), operator (loggar flygningar, sätter områden), admin (beslutar uppdrag, hanterar medlemmar).

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- Celler där organisationen opererar; workern föreslår uppdrag bara här.
  area_cells integer[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.memberships (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('viewer', 'operator', 'admin')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role text not null check (role in ('viewer', 'operator', 'admin')),
  token uuid not null unique default gen_random_uuid(),
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz
);
create index if not exists invitations_email_idx on public.invitations (lower(email));

-- ---------- Hjälpfunktioner (security definer så att de kan läsa memberships utan RLS-rekursion) ----------
create or replace function public.org_role(p_org uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.memberships where org_id = p_org and user_id = auth.uid();
$$;

create or replace function public.has_org_role(p_org uuid, p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships
    where org_id = p_org and user_id = auth.uid() and role = any(p_roles)
  );
$$;

create or replace function public.my_orgs()
returns table (org_id uuid, name text, role text, area_cells integer[])
language sql stable security definer set search_path = public as $$
  select o.id, o.name, m.role, o.area_cells
  from public.memberships m join public.organizations o on o.id = m.org_id
  where m.user_id = auth.uid()
  order by o.created_at;
$$;

-- ---------- Organisationer och medlemskap ----------
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.invitations enable row level security;

create policy "members read org" on public.organizations for select to authenticated
  using (public.has_org_role(id, array['viewer', 'operator', 'admin']));
create policy "operators update org area" on public.organizations for update to authenticated
  using (public.has_org_role(id, array['operator', 'admin']))
  with check (public.has_org_role(id, array['operator', 'admin']));

create policy "members read memberships" on public.memberships for select to authenticated
  using (public.has_org_role(org_id, array['viewer', 'operator', 'admin']));
create policy "admins change roles" on public.memberships for update to authenticated
  using (public.has_org_role(org_id, array['admin']))
  with check (public.has_org_role(org_id, array['admin']));
create policy "admins remove members" on public.memberships for delete to authenticated
  using (public.has_org_role(org_id, array['admin']) and user_id <> auth.uid());

create policy "admins read invitations" on public.invitations for select to authenticated
  using (public.has_org_role(org_id, array['admin']));
create policy "admins create invitations" on public.invitations for insert to authenticated
  with check (public.has_org_role(org_id, array['admin']));
create policy "admins delete invitations" on public.invitations for delete to authenticated
  using (public.has_org_role(org_id, array['admin']));

-- Medlemslista med e-post (auth.users är inte läsbar direkt).
create or replace function public.org_members(p_org uuid)
returns table (user_id uuid, email text, role text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, m.role, m.created_at
  from public.memberships m join auth.users u on u.id = m.user_id
  where m.org_id = p_org and public.has_org_role(p_org, array['viewer', 'operator', 'admin'])
  order by m.created_at;
$$;

-- Visa vad en inbjudan gäller innan man loggat in (bara med rätt token).
create or replace function public.invitation_info(p_token uuid)
returns table (org_name text, email text, role text, valid boolean)
language sql stable security definer set search_path = public as $$
  select o.name, i.email, i.role, (i.accepted_at is null and i.expires_at > now())
  from public.invitations i join public.organizations o on o.id = i.org_id
  where i.token = p_token;
$$;

-- Acceptera en inbjudan: e-posten måste stämma med den inloggade användaren.
create or replace function public.accept_invitation(p_token uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv public.invitations;
begin
  select * into inv from public.invitations where token = p_token for update;
  if inv.id is null then raise exception 'Inbjudan finns inte'; end if;
  if inv.accepted_at is not null then raise exception 'Inbjudan är redan använd'; end if;
  if inv.expires_at < now() then raise exception 'Inbjudan har gått ut'; end if;
  if lower(inv.email) <> lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'Inbjudan gäller en annan e-postadress';
  end if;
  insert into public.memberships (org_id, user_id, role) values (inv.org_id, auth.uid(), inv.role)
  on conflict (org_id, user_id) do update set role = excluded.role;
  update public.invitations set accepted_at = now() where id = inv.id;
  return inv.org_id;
end;
$$;

-- Bara inbjudna e-postadresser får skapa konto.
create or replace function public.require_invitation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.invitations
    where lower(email) = lower(new.email) and accepted_at is null and expires_at > now()
  ) then
    raise exception 'CloudMeter kräver en inbjudan för att skapa konto';
  end if;
  return new;
end;
$$;

drop trigger if exists require_invitation on auth.users;
create trigger require_invitation before insert on auth.users
  for each row execute function public.require_invitation();

-- ---------- Områdespar och uppdrag per organisation ----------
alter table public.region_pairs add column if not exists org_id uuid references public.organizations(id) on delete cascade;
drop policy if exists "auth read region_pairs" on public.region_pairs;
drop policy if exists "auth insert region_pairs" on public.region_pairs;
drop policy if exists "owner update region_pairs" on public.region_pairs;
drop policy if exists "owner delete region_pairs" on public.region_pairs;
create policy "members read pairs" on public.region_pairs for select to authenticated
  using (public.has_org_role(org_id, array['viewer', 'operator', 'admin']));
create policy "operators create pairs" on public.region_pairs for insert to authenticated
  with check (public.has_org_role(org_id, array['operator', 'admin']));
create policy "operators update pairs" on public.region_pairs for update to authenticated
  using (public.has_org_role(org_id, array['operator', 'admin']));
create policy "operators delete pairs" on public.region_pairs for delete to authenticated
  using (public.has_org_role(org_id, array['operator', 'admin']));

-- Gamla globala förslag saknar organisation och tas bort.
delete from public.missions;
alter table public.missions add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.missions drop constraint if exists missions_cell_id_planned_time_key;
alter table public.missions add constraint missions_org_cell_time_key unique (org_id, cell_id, planned_time);
alter table public.missions add column if not exists reasons_en jsonb not null default '[]'::jsonb;
alter table public.seedability add column if not exists reasons_en jsonb not null default '[]'::jsonb;

drop policy if exists "auth read missions" on public.missions;
drop policy if exists "auth decide missions" on public.missions;
create policy "members read missions" on public.missions for select to authenticated
  using (public.has_org_role(org_id, array['viewer', 'operator', 'admin']));
create policy "admins decide missions" on public.missions for update to authenticated
  using (public.has_org_role(org_id, array['admin']) and randomized_control = false)
  with check (randomized_control = false);

-- ---------- Flyglogg ----------
create table if not exists public.flights (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  mission_id uuid references public.missions(id) on delete set null,
  cell_id integer references public.grid_cells(id),
  started_at timestamptz not null,
  ended_at timestamptz,
  lat double precision,
  lon double precision,
  altitude_m real,
  aircraft text not null,          -- drönare/flygplan, t.ex. registrering eller serienummer
  pilot text not null,
  material text not null,          -- t.ex. hygroskopisk fackla, salt, silverjodid
  amount real,
  amount_unit text,
  result_notes text,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  constraint flights_time_order check (ended_at is null or ended_at >= started_at)
);
create index if not exists flights_org_time_idx on public.flights (org_id, started_at desc);
alter table public.flights enable row level security;

create policy "members read flights" on public.flights for select to authenticated
  using (public.has_org_role(org_id, array['viewer', 'operator', 'admin']));
create policy "operators log flights" on public.flights for insert to authenticated
  with check (public.has_org_role(org_id, array['operator', 'admin']));
create policy "operators edit flights" on public.flights for update to authenticated
  using (public.has_org_role(org_id, array['operator', 'admin']));
create policy "admins delete flights" on public.flights for delete to authenticated
  using (public.has_org_role(org_id, array['admin']));

-- En loggad flygning på ett uppdrag markerar det som genomfört. Kontrolltillfällen kan aldrig flygas.
create or replace function public.flight_marks_mission()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  m public.missions;
begin
  if new.mission_id is null then return new; end if;
  select * into m from public.missions where id = new.mission_id;
  if m.org_id <> new.org_id then raise exception 'Uppdraget tillhör en annan organisation'; end if;
  if m.randomized_control then raise exception 'Slumpade kontrolltillfällen får inte flygas'; end if;
  if m.status not in ('approved', 'flown') then raise exception 'Uppdraget måste vara godkänt innan det flygs'; end if;
  update public.missions set status = 'flown', decided_at = coalesce(decided_at, now()) where id = new.mission_id;
  if new.cell_id is null then new.cell_id := m.cell_id; end if;
  return new;
end;
$$;
drop trigger if exists flight_marks_mission on public.flights;
create trigger flight_marks_mission before insert on public.flights
  for each row execute function public.flight_marks_mission();

-- Ögonblicksbild med engelska skäl.
create or replace function public.forecast_snapshot_v2(p_time timestamptz)
returns table (cell_id integer, vars jsonb, score smallint, reasons jsonb, reasons_en jsonb)
language sql stable set search_path = public as $$
  select f.cell_id, f.vars, s.score, s.reasons, s.reasons_en
  from public.forecast_hourly f
  left join public.seedability s on s.cell_id = f.cell_id and s.valid_time = f.valid_time
  where f.valid_time = p_time;
$$;
