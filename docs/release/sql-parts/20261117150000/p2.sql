revoke all on function public.qb_family_apply(text, text, text), public.qb_family_my_application(), public.qb_family_applications_pending(), public.qb_family_application_decide(uuid, boolean, text) from public, anon;
grant execute on function public.qb_family_apply(text, text, text), public.qb_family_my_application(), public.qb_family_applications_pending(), public.qb_family_application_decide(uuid, boolean, text) to authenticated;
revoke all on function quizbox_core.family_creation_allowed(uuid), quizbox_core.family_workspace_guard() from public, anon, authenticated;
