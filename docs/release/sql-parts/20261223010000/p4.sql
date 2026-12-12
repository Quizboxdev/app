-- ───────────── reading ─────────────
-- The signed-in learner's own prizes, with the details they gave.
create or replace function public.interschool_my_prizes() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_interschool.require_prizes();
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'competition_id', c.id, 'competition', c.title, 'division', d.title, 'rank', x.rank, 'kind', x.kind, 'amount_minor', x.amount_minor, 'description', x.description,
      'status', x.status, 'hold_reason', x.hold_reason, 'payee_name', x.payee_name, 'payee_phone', x.payee_phone, 'payment_reference', x.payment_reference, 'paid_at', x.paid_at) order by x.created_at desc)
    from quizbox_interschool.prizes x join quizbox_interschool.competitions c on c.id = x.competition_id join quizbox_interschool.divisions d on d.id = x.division_id where x.user_id = auth.uid()), '[]'::jsonb);
end $fn$;

-- The prizes of one competition, for its organiser (names, ranks and status) and for administrators (also the payee details, checks and reference).
create or replace function public.interschool_prizes_for(p_competition uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare c quizbox_interschool.competitions; admin boolean;
begin
  perform quizbox_interschool.require_prizes();
  c := quizbox_interschool.managed(p_competition);
  admin := quizbox_interschool.is_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'division', d.title, 'rank', x.rank, 'kind', x.kind, 'amount_minor', x.amount_minor, 'description', x.description, 'status', x.status, 'hold_reason', x.hold_reason,
      'winner', case when exists (select 1 from public.student_profiles s where s.user_id = x.user_id and s.managed_by is not null) then quizbox_interschool.short_name(x.user_id) else p.full_name end)
      || case when admin then jsonb_build_object('user_id', x.user_id, 'payee_name', x.payee_name, 'payee_phone', x.payee_phone, 'name_match', x.name_match, 'verified_by', x.verified_by, 'verify_note', x.verify_note,
           'approved_by', x.approved_by, 'paid_by', x.paid_by, 'paid_at', x.paid_at, 'payment_reference', x.payment_reference, 'void_reason', x.void_reason) else '{}'::jsonb end
      order by d.position, x.rank)
    from quizbox_interschool.prizes x join quizbox_interschool.divisions d on d.id = x.division_id join public.profiles p on p.id = x.user_id where x.competition_id = c.id), '[]'::jsonb);
end $fn$;

revoke all on function quizbox_interschool.require_prizes(), quizbox_interschool.require_prize_admin(), quizbox_interschool.cash_prizes_allowed(), quizbox_interschool.norm_phone(text),
  quizbox_interschool.names_match(text, text), quizbox_interschool.prize_event(uuid, text, text) from public, anon, authenticated;
revoke all on function public.interschool_prize_rules_set(uuid, jsonb), public.interschool_prize_rules_copy(uuid, uuid), public.interschool_prize_rules(uuid), public.interschool_prizes_generate(uuid),
  public.interschool_prize_claim(uuid, text, text), public.interschool_prize_verify(uuid, text), public.interschool_prize_approve(uuid), public.interschool_prize_mark_paid(uuid, text),
  public.interschool_prize_set_hold(uuid, boolean, text), public.interschool_prize_void(uuid, text), public.interschool_my_prizes(), public.interschool_prizes_for(uuid) from public, anon, authenticated;
grant execute on function public.interschool_prize_rules_set(uuid, jsonb), public.interschool_prize_rules_copy(uuid, uuid), public.interschool_prize_rules(uuid), public.interschool_prizes_generate(uuid),
  public.interschool_prize_claim(uuid, text, text), public.interschool_prize_verify(uuid, text), public.interschool_prize_approve(uuid), public.interschool_prize_mark_paid(uuid, text),
  public.interschool_prize_set_hold(uuid, boolean, text), public.interschool_prize_void(uuid, text), public.interschool_my_prizes(), public.interschool_prizes_for(uuid) to authenticated;


notify pgrst, 'reload schema';
