revoke all on function public.league_results_runs(), public.league_results_compute_batch(uuid, uuid, uuid, text, integer), public.league_question_impact(uuid), public.league_question_withdraw(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.league_results_runs(), public.league_results_compute_batch(uuid, uuid, uuid, text, integer), public.league_question_impact(uuid), public.league_question_withdraw(uuid, text, integer) to authenticated;


notify pgrst, 'reload schema';
