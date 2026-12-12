-- QuizBox inter-school weekly series, slice 2: do not repeat questions across the weeks of a series (docs/interschool/WEEKLY_SERIES.md).
-- Until now a paper never repeated a question inside one division, but nothing stopped week 2 from drawing the same questions as week 1.
-- With flags.interschool_series_fresh ON, freezing a paper that belongs to a series first draws only questions that no other week of that series has used.
-- If the bank is too small for that, it falls back to the questions whose last use is oldest, and records how many were repeated (papers.series_repeats), so a short bank shows up instead of failing the week.
-- Flag OFF (the default), or a competition that is not part of a series: the function behaves exactly as before (same pool, same random draw).
-- The existing hard rule is untouched: a question is never used twice inside one division.
-- Ships OFF behind flags.interschool_series_fresh (it needs flags.interschool_series). Additive and idempotent. Rollback: supabase/rollback/interschool_series_fresh.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.interschool_series_fresh', 'false'::jsonb, 'Inter-school weekly series: do not repeat questions used in earlier weeks of the same series'
where not exists (select 1 from public.platform_settings p where p.key = 'flags.interschool_series_fresh' and p.scope_type = 'global');

-- How many questions of a frozen paper had already been used in another week of its series (0 when the bank was big enough, or the series rule was off).
alter table quizbox_interschool.papers add column if not exists series_repeats integer not null default 0 check (series_repeats >= 0);

create or replace function quizbox_interschool.freeze_paper(p_round uuid, p_fixture uuid, p_levels text[], p_sections jsonb) returns uuid language plpgsql security definer set search_path = '' as $fn$
declare paper uuid; s jsonb; subject uuid; nodes uuid[]; n integer; pos integer := 0; d text; need integer; got integer; report jsonb;
        sid uuid; fresh boolean := false; repeats integer := 0; want integer; took integer; pass integer;
begin
  report := quizbox_interschool.section_report(p_levels, p_sections);
  if exists (select 1 from jsonb_array_elements(report) r where not (r.value ->> 'ok')::boolean) then raise exception 'IS_NOT_ENOUGH_QUESTIONS' using errcode = '55000', detail = report::text; end if;
  -- the series this paper belongs to, when there is one and the series rule is on
  select i.series_id into sid from quizbox_interschool.rounds r join quizbox_interschool.divisions dv on dv.id = r.division_id
    join quizbox_interschool.series_instances i on i.competition_id = dv.competition_id where r.id = p_round;
  fresh := sid is not null and coalesce(quizbox_core.flag('flags.interschool_series_fresh'), false);
  -- two weeks of one series frozen at the same moment must not both pick the same unused questions
  if fresh then perform pg_advisory_xact_lock(hashtextextended(sid::text, 0)); end if;
  insert into quizbox_interschool.papers(round_id, fixture_id) values (p_round, p_fixture) returning id into paper;
  for s in select value from jsonb_array_elements(p_sections) loop
    subject := (s ->> 'subject_id')::uuid; n := (s ->> 'count')::integer;
    nodes := case when jsonb_typeof(s -> 'node_ids') = 'array' and jsonb_array_length(s -> 'node_ids') > 0 then array(select jsonb_array_elements_text(s -> 'node_ids'))::uuid[] end;
    got := 0;
    for d, need in
      select key, value::integer from jsonb_each_text(case when jsonb_typeof(s -> 'difficulty') = 'object' then s -> 'difficulty' else jsonb_build_object('any', n) end) loop
      want := need;
      -- pass 1: questions no other week of the series has used (or any question, when the series rule is off). pass 2 (series rule only): oldest-used first.
      for pass in 1..2 loop
        exit when want <= 0 or (pass = 2 and not fresh);
        insert into quizbox_interschool.paper_questions(paper_id, position, source_question_id, source_version, subject_node_id, difficulty, question_text, options, correct_index, explanation)
        with used as (
          select pq.source_question_id as qid, max(pp.frozen_at) as last_use
            from quizbox_interschool.series_instances i join quizbox_interschool.divisions dv on dv.competition_id = i.competition_id
              join quizbox_interschool.rounds rr on rr.division_id = dv.id join quizbox_interschool.papers pp on pp.round_id = rr.id
              join quizbox_interschool.paper_questions pq on pq.paper_id = pp.id
           where fresh and i.series_id = sid and pp.id <> paper
           group by pq.source_question_id)
        select paper, pos + row_number() over (order by x.ord), x.id, x.version, subject, x.difficulty, x.question_text,
               case when upper(coalesce(x.answer_type, '')) = 'TRUE_FALSE' then jsonb_build_array(x.option_a, x.option_b) else jsonb_build_array(x.option_a, x.option_b, x.option_c, x.option_d) end,
               ascii(upper(x.correct_answer)) - 65, x.explanation
          from (select cand.* from (
                  select q.id, q.version, p.difficulty, q.question_text, q.answer_type, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.explanation,
                         row_number() over (order by case when pass = 2 then u.last_use end asc nulls first, random()) as ord
                    from quizbox_interschool.pool(p_levels, subject, nodes) p join public.questions q on q.id = p.question_id
                    left join used u on u.qid = q.id
                   where (d = 'any' or p.difficulty = d)
                     -- a question already used in any paper of this division is not repeated
                     and not exists (select 1 from quizbox_interschool.paper_questions pq join quizbox_interschool.papers pp on pp.id = pq.paper_id join quizbox_interschool.rounds r on r.id = pp.round_id
                                      where r.division_id = (select r2.division_id from quizbox_interschool.rounds r2 where r2.id = p_round) and pq.source_question_id = q.id)
                     -- pass 1 with the series rule: not used in any other week of the series
                     and (pass = 2 or u.qid is null)
                   order by ord limit want * 3 + 30) cand
                -- the full availability rule (approved sources, market) is checked on the short list only
                where (select public.qb_question_is_available(q2) from public.questions q2 where q2.id = cand.id)
                order by cand.ord limit want) x;
        get diagnostics took = row_count;
        pos := pos + took; got := got + took; want := want - took;
        if pass = 2 then repeats := repeats + took; end if;
      end loop;
    end loop;
    if got < n then raise exception 'IS_NOT_ENOUGH_QUESTIONS' using errcode = '55000', detail = 'questions already used in other rounds of this division'; end if;
  end loop;
  if repeats > 0 then update quizbox_interschool.papers set series_repeats = repeats where id = paper; end if;
  return paper;
end $fn$;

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

commit;
notify pgrst, 'reload schema';
