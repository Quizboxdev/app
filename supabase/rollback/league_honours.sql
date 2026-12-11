-- Undo 20261219030000_league_honours. Run the notices rollback first. Special achievements given are dropped with their table.
begin;
drop function if exists public.league_special_mine(uuid);
drop function if exists public.league_special_award(text, integer);
drop function if exists public.league_special_decide(text, text, numeric, text);
drop function if exists public.league_special_admin();
drop function if exists public.league_hall_of_fame(integer);
drop function if exists quizbox_league.require_special_admin();
drop function if exists quizbox_league.require_special_on();
drop function if exists quizbox_league.special_pending(text);
drop function if exists quizbox_league.special_qualifiers(text, numeric);
drop table if exists quizbox_league.special_awards;
drop table if exists quizbox_league.special_definitions;
delete from public.platform_settings where key in ('flags.league_hall_of_fame_v1', 'flags.league_special_awards_v1') and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
