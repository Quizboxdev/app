-- Undo 20261218010000_league_results_console. Exclusions already recorded and results already stored stay (they are append-only history).
begin;
drop function if exists public.league_question_withdraw(uuid, text, integer);
drop function if exists public.league_question_impact(uuid);
drop function if exists public.league_results_compute_batch(uuid, uuid, uuid, text, integer);
drop function if exists public.league_results_runs();
drop function if exists quizbox_league.question_impact(uuid);
drop function if exists quizbox_league.require_results_console_admin();
delete from public.platform_settings where key = 'flags.league_results_console_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
