-- For each week of a series: how many questions its papers hold and how many of them had been used in another week. A rising number means the question bank is running short for this series.
create or replace function public.interschool_series_usage(p_series uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare s quizbox_interschool.series;
begin
  s := quizbox_interschool.series_managed(p_series);
  return jsonb_build_object('series', s.id, 'fresh_rule_on', coalesce(quizbox_core.flag('flags.interschool_series_fresh'), false),
    'weeks', coalesce((select jsonb_agg(jsonb_build_object('competition_id', c.id, 'title', c.title, 'starts_at', i.starts_at, 'status', c.status,
        'questions', (select count(*) from quizbox_interschool.paper_questions pq join quizbox_interschool.papers p on p.id = pq.paper_id join quizbox_interschool.rounds r on r.id = p.round_id join quizbox_interschool.divisions dv on dv.id = r.division_id where dv.competition_id = c.id),
        'repeated', (select coalesce(sum(p.series_repeats), 0) from quizbox_interschool.papers p join quizbox_interschool.rounds r on r.id = p.round_id join quizbox_interschool.divisions dv on dv.id = r.division_id where dv.competition_id = c.id)) order by i.starts_at)
      from quizbox_interschool.series_instances i join quizbox_interschool.competitions c on c.id = i.competition_id where i.series_id = s.id), '[]'::jsonb));
end $fn$;

revoke all on function public.interschool_series_usage(uuid) from public, anon, authenticated;
grant execute on function public.interschool_series_usage(uuid) to authenticated;


notify pgrst, 'reload schema';
