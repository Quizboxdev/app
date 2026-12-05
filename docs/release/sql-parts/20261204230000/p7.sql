-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_policy_on(), quizbox_league.require_policy_admin(), quizbox_league.policy_version_guard(), quizbox_league.policy_guard(), quizbox_league.policy_event_guard(),
  quizbox_league.policy_defaults(), quizbox_league.policy_extension_keys(), quizbox_league.policy_extension_defaults(), quizbox_league.policy_extension_problems(jsonb), quizbox_league.policy_num(jsonb, text), quizbox_league.policy_shape_problems(jsonb), quizbox_league.policy_content_check(jsonb), quizbox_league.policy_fingerprint(jsonb, date),
  quizbox_league.policy_active_version(uuid, text, date), quizbox_league.policy_version_json(quizbox_league.scoring_policy_versions, boolean), quizbox_league.policy_event(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.league_policy_create(uuid, text, text), public.league_policy_draft(uuid, jsonb, date, text), public.league_policy_revise(uuid, jsonb, date, text), public.league_policy_dry_run(uuid),
  public.league_policy_approve(uuid, text), public.league_policy_reject(uuid, text), public.league_policy_retire(uuid, date, text), public.league_policy_active(uuid, text, date), public.league_policy_list(uuid),
  public.league_policy_events(uuid) from public, anon, authenticated;
grant execute on function public.league_policy_create(uuid, text, text), public.league_policy_draft(uuid, jsonb, date, text), public.league_policy_revise(uuid, jsonb, date, text), public.league_policy_dry_run(uuid),
  public.league_policy_approve(uuid, text), public.league_policy_reject(uuid, text), public.league_policy_retire(uuid, date, text), public.league_policy_active(uuid, text, date), public.league_policy_list(uuid),
  public.league_policy_events(uuid) to authenticated;


notify pgrst, 'reload schema';
