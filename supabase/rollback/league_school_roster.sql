-- Rollback of 20261204130000_league_school_roster.sql (slice D). The migration only added two read functions, so this removes them and changes no data.
-- Run it before the rollbacks of slices C, B and A if all are to be undone.
begin;
drop function if exists public.league_my_schools();
drop function if exists public.league_school_roster(uuid, integer, integer);
commit;
notify pgrst, 'reload schema';
