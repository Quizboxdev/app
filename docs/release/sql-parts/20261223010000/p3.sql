-- ───────────── the winner claims ─────────────
create or replace function public.interschool_prize_claim(p_prize uuid, p_name text, p_phone text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes; nm text := btrim(coalesce(p_name, '')); ph text := quizbox_interschool.norm_phone(p_phone); match boolean;
begin
  perform quizbox_interschool.require_prizes();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null or x.user_id <> auth.uid() then raise exception 'IS_NOT_AUTHORISED' using errcode = '42501'; end if;
  if x.status not in ('AWAITING_CLAIM', 'CLAIMED') then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if length(nm) not between 3 and 120 then raise exception 'IS_NAME_REQUIRED' using errcode = '22023'; end if;
  if ph is null then raise exception 'IS_PHONE_INVALID' using errcode = '22023'; end if;
  match := quizbox_interschool.names_match(nm, (select p.full_name from public.profiles p where p.id = x.user_id));
  update quizbox_interschool.prizes set status = 'CLAIMED', payee_name = nm, payee_phone = ph, name_match = match, claimed_at = now() where id = x.id;
  perform quizbox_interschool.prize_event(x.id, 'CLAIMED', case when match then null else 'name differs from the profile name' end);
  return jsonb_build_object('ok', true, 'status', 'CLAIMED', 'name_match', match);
end $fn$;

-- ───────────── administrators ─────────────
-- Step 1: an administrator has checked who the winner is (for example against school records or a call to the school) and says so in a note.
create or replace function public.interschool_prize_verify(p_prize uuid, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes; need integer;
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if x.status <> 'CLAIMED' then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  need := case when x.name_match then 5 else 15 end;   -- a name that does not match the profile needs a fuller note
  if length(btrim(coalesce(p_note, ''))) < need then raise exception 'IS_REASON_REQUIRED' using errcode = '22023'; end if;
  update quizbox_interschool.prizes set status = 'VERIFIED', verified_by = auth.uid(), verified_at = now(), verify_note = btrim(p_note) where id = x.id;
  perform quizbox_interschool.prize_event(x.id, 'VERIFIED', btrim(p_note));
  perform quizbox_interschool.audit('prize_verified', x.competition_id, jsonb_build_object('prize', x.id));
  return jsonb_build_object('ok', true, 'status', 'VERIFIED');
end $fn$;

-- Step 2: a DIFFERENT administrator approves. Nobody approves a prize they verified.
create or replace function public.interschool_prize_approve(p_prize uuid) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes;
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if x.status <> 'VERIFIED' then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if x.verified_by = auth.uid() then raise exception 'IS_SECOND_APPROVER_REQUIRED' using errcode = '42501'; end if;
  if x.kind = 'CASH' and not quizbox_interschool.cash_prizes_allowed() then raise exception 'IS_CASH_PRIZES_OFF' using errcode = '55000'; end if;
  update quizbox_interschool.prizes set status = 'APPROVED', approved_by = auth.uid(), approved_at = now() where id = x.id;
  perform quizbox_interschool.prize_event(x.id, 'APPROVED');
  perform quizbox_interschool.audit('prize_approved', x.competition_id, jsonb_build_object('prize', x.id));
  return jsonb_build_object('ok', true, 'status', 'APPROVED');
end $fn$;

-- Step 3: after a person has paid or delivered the prize outside QuizBox, record the reference. A reference can be used only once.
create or replace function public.interschool_prize_mark_paid(p_prize uuid, p_reference text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes; ref text := btrim(coalesce(p_reference, ''));
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if x.status <> 'APPROVED' then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if length(ref) not between 4 and 60 then raise exception 'IS_REFERENCE_INVALID' using errcode = '22023'; end if;
  if x.kind = 'CASH' and not quizbox_interschool.cash_prizes_allowed() then raise exception 'IS_CASH_PRIZES_OFF' using errcode = '55000'; end if;
  begin
    update quizbox_interschool.prizes set status = 'PAID', paid_by = auth.uid(), paid_at = now(), payment_reference = ref where id = x.id;
  exception when unique_violation then raise exception 'IS_REFERENCE_USED' using errcode = '23505';
  end;
  perform quizbox_interschool.prize_event(x.id, 'PAID', ref);
  perform quizbox_interschool.audit('prize_paid', x.competition_id, jsonb_build_object('prize', x.id));
  perform quizbox_interschool.notify(x.user_id, 'Your prize has been sent', 'Reference: ' || ref, '/interschool/prizes');
  return jsonb_build_object('ok', true, 'status', 'PAID');
end $fn$;

-- Puts a prize on hold (for example a doubt about who the winner is) or lifts the hold, returning it to where it was.
create or replace function public.interschool_prize_set_hold(p_prize uuid, p_hold boolean, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes;
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'IS_REASON_REQUIRED' using errcode = '22023'; end if;
  if p_hold then
    if x.status not in ('AWAITING_CLAIM', 'CLAIMED', 'VERIFIED', 'APPROVED') then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
    update quizbox_interschool.prizes set status = 'HELD', held_from = x.status, hold_reason = btrim(p_note) where id = x.id;
    perform quizbox_interschool.prize_event(x.id, 'HELD', btrim(p_note));
  else
    if x.status <> 'HELD' then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
    update quizbox_interschool.prizes set status = x.held_from, held_from = null, hold_reason = null where id = x.id;
    perform quizbox_interschool.prize_event(x.id, 'RELEASED', btrim(p_note));
  end if;
  perform quizbox_interschool.audit(case when p_hold then 'prize_held' else 'prize_released' end, x.competition_id, jsonb_build_object('prize', x.id));
  return jsonb_build_object('ok', true, 'status', (select status from quizbox_interschool.prizes where id = x.id));
end $fn$;

-- Cancels a prize that was never paid. The rank is not issued again.
create or replace function public.interschool_prize_void(p_prize uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes;
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if x.status in ('PAID', 'VOID') then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'IS_REASON_REQUIRED' using errcode = '22023'; end if;
  update quizbox_interschool.prizes set status = 'VOID', void_reason = btrim(p_reason) where id = x.id;
  perform quizbox_interschool.prize_event(x.id, 'VOID', btrim(p_reason));
  perform quizbox_interschool.audit('prize_void', x.competition_id, jsonb_build_object('prize', x.id));
  return jsonb_build_object('ok', true, 'status', 'VOID');
end $fn$;
