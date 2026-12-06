-- Publik bucket för globala väderfiler (GFS) som webbkartan läser direkt.
insert into storage.buckets (id, name, public, file_size_limit)
values ('weather', 'weather', true, 5242880)
on conflict (id) do update set public = true;
