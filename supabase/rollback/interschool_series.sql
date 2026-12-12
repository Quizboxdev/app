-- Rollback of 20261221010000_interschool_series.sql. The series records are lost: export them first if they matter.
-- The competitions the series created are ordinary competitions and are NOT touched.
begin;
drop function if exists public.interschool_series_create(text, uuid, integer);
drop function if exists public.interschool_series_create_instance(uuid, timestamptz);
drop function if exists public.interschool_series_set_status(uuid, text);
drop function if exists public.interschool_series_list();
drop function if exists quizbox_interschool.series_managed(uuid, boolean);
drop function if exists quizbox_interschool.require_series();
drop table if exists quizbox_interschool.series_instances;
drop table if exists quizbox_interschool.series;
delete from public.platform_settings where scope_type = 'global' and key = 'flags.interschool_series';
commit;
notify pgrst, 'reload schema';
