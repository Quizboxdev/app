grant execute on function public.league_school_dashboard_periods(uuid), public.league_school_dashboard_for(uuid, uuid, uuid, text) to authenticated;


notify pgrst, 'reload schema';
