-- Removes the two administrator reads. Snapshots, rows, the lifecycle functions and the flag are untouched.
begin;
drop function if exists public.league_publication_list(uuid);
drop function if exists public.league_publication_rows(uuid);
commit;
notify pgrst, 'reload schema';
