-- Rollback of 20261204100000_league_hierarchy_foundation.sql.
-- Drops the Academic League hierarchy objects. Enrolment history, regions, school mappings and periods held in quizbox_league are DELETED with the schema:
-- export them first if any real data was written (select * from quizbox_league.learner_enrolments, and the other four tables). No existing table, function or policy is changed by the migration, so nothing else needs undoing.
begin;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'league_region_create', 'league_district_create', 'league_regions', 'league_geo_set', 'league_geo_preview', 'league_geo_apply', 'league_period_create', 'league_periods',
      'league_enrol', 'league_transfer', 'league_promote', 'league_end_enrolment', 'league_cohort_at', 'league_enrolment_history')
  loop execute format('drop function if exists %s cascade', f.sig); end loop;
end $$;
drop schema if exists quizbox_league cascade;
delete from public.platform_settings where scope_type = 'global' and key = 'flags.league_hierarchy';
commit;
notify pgrst, 'reload schema';
