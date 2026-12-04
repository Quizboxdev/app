-- Rollback of 20261204110000_league_enrolment_backfill.sql (slice B). Run it BEFORE supabase/rollback/league_hierarchy_foundation.sql if both are to be undone.
-- Removes the three backfill functions and the private helpers, and puts the slice A version of enrolment_json back.
-- It does NOT delete backfilled enrolments or the basis column: enrolment history is never rewritten, and a row may already have been used or closed.
-- If a person really wants the untouched backfilled rows gone (for example a backfill run against the wrong market), run the optional block at the end by hand after exporting them.
begin;
drop function if exists public.league_backfill_preview(uuid);
drop function if exists public.league_backfill_apply(uuid, boolean, integer);
drop function if exists public.league_reconcile_report(uuid);
drop function if exists quizbox_league.backfill_plan();
drop function if exists quizbox_league.profile_level(text, text);

create or replace function quizbox_league.enrolment_json(e quizbox_league.learner_enrolments) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object(
    'enrolment_id', e.id, 'learner_user_id', e.learner_user_id, 'market_id', e.market_id, 'institution_id', e.institution_id, 'class_id', e.class_id,
    'level_code', e.level_code, 'section', e.section, 'valid_from', e.valid_from, 'valid_to', e.valid_to, 'verification', e.verification, 'source', e.source, 'end_reason', e.end_reason,
    'region', (select jsonb_build_object('id', r.id, 'key', r.key, 'name', r.name) from quizbox_league.institution_geo g join quizbox_league.regions r on r.id = g.region_id where g.institution_id = e.institution_id),
    'district', (select jsonb_build_object('id', d.id, 'key', d.key, 'name', d.name) from quizbox_league.institution_geo g join quizbox_league.districts d on d.id = g.district_id where g.institution_id = e.institution_id),
    'entered_period', (select jsonb_build_object('id', p.id, 'academic_year', p.academic_year, 'term', p.term) from quizbox_league.academic_periods p
                         where p.market_id = e.market_id and p.starts_on <= e.valid_from and e.valid_from < p.ends_on limit 1))
$fn$;
commit;
notify pgrst, 'reload schema';

-- OPTIONAL, destructive, run by hand only. Deletes backfilled rows that were never closed (nothing else referenced them yet). Export first:
--   copy (select * from quizbox_league.learner_enrolments where source = 'BACKFILL') to stdout with csv header;
-- begin;
-- alter table quizbox_league.learner_enrolments disable trigger learner_enrolments_guard;
-- delete from quizbox_league.learner_enrolments where source = 'BACKFILL' and valid_to is null;
-- alter table quizbox_league.learner_enrolments enable trigger learner_enrolments_guard;
-- commit;
