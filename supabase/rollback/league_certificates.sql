-- Undo 20261219040000_league_certificates. Nothing is stored by it.
begin;
drop function if exists public.league_badge_certificate(uuid);
delete from public.platform_settings where key = 'flags.league_certificates_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
