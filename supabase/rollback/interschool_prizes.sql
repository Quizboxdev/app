-- Rollback of 20261223010000_interschool_prizes.sql.
-- WARNING: this deletes the prize rules, the prizes and their history (who was verified, who approved, the payment references). Export them first if any prize has been paid.
-- The competitions and their results are not touched.
begin;
drop function if exists public.interschool_prize_rules_set(uuid, jsonb);
drop function if exists public.interschool_prize_rules_copy(uuid, uuid);
drop function if exists public.interschool_prize_rules(uuid);
drop function if exists public.interschool_prizes_generate(uuid);
drop function if exists public.interschool_prize_claim(uuid, text, text);
drop function if exists public.interschool_prize_verify(uuid, text);
drop function if exists public.interschool_prize_approve(uuid);
drop function if exists public.interschool_prize_mark_paid(uuid, text);
drop function if exists public.interschool_prize_set_hold(uuid, boolean, text);
drop function if exists public.interschool_prize_void(uuid, text);
drop function if exists public.interschool_my_prizes();
drop function if exists public.interschool_prizes_for(uuid);
drop function if exists quizbox_interschool.prize_event(uuid, text, text);
drop function if exists quizbox_interschool.names_match(text, text);
drop function if exists quizbox_interschool.norm_phone(text);
drop function if exists quizbox_interschool.cash_prizes_allowed();
drop function if exists quizbox_interschool.require_prize_admin();
drop function if exists quizbox_interschool.require_prizes();
drop table if exists quizbox_interschool.prize_events;
drop table if exists quizbox_interschool.prizes;
drop table if exists quizbox_interschool.prize_rules;
delete from public.platform_settings where scope_type = 'global' and key in ('flags.interschool_prizes', 'interschool.cash_prizes_allowed');
commit;
notify pgrst, 'reload schema';
