-- Rollback of 20261222010000_interschool_series_fresh.sql. Roll this back BEFORE supabase/rollback/interschool_series.sql (the new freeze_paper reads the series tables).
-- It puts back the original freeze_paper from 20261126100000_interschool_core.sql, removes the usage function, the repeat counter and the flag.
-- Papers already frozen are not changed; only the count of repeated questions is lost.
begin;
drop function if exists public.interschool_series_usage(uuid);

-- Freezes a paper: copies the chosen questions (text, options, key, version) so later edits to the bank cannot change a competition.
create or replace function quizbox_interschool.freeze_paper(p_round uuid, p_fixture uuid, p_levels text[], p_sections jsonb) returns uuid language plpgsql security definer set search_path = '' as $fn$
declare paper uuid; s jsonb; subject uuid; nodes uuid[]; n integer; pos integer := 0; d text; need integer; got integer; report jsonb;
begin
  report := quizbox_interschool.section_report(p_levels, p_sections);
  if exists (select 1 from jsonb_array_elements(report) r where not (r.value ->> 'ok')::boolean) then raise exception 'IS_NOT_ENOUGH_QUESTIONS' using errcode = '55000', detail = report::text; end if;
  insert into quizbox_interschool.papers(round_id, fixture_id) values (p_round, p_fixture) returning id into paper;
  for s in select value from jsonb_array_elements(p_sections) loop
    subject := (s ->> 'subject_id')::uuid; n := (s ->> 'count')::integer;
    nodes := case when jsonb_typeof(s -> 'node_ids') = 'array' and jsonb_array_length(s -> 'node_ids') > 0 then array(select jsonb_array_elements_text(s -> 'node_ids'))::uuid[] end;
    got := 0;
    for d, need in
      select key, value::integer from jsonb_each_text(case when jsonb_typeof(s -> 'difficulty') = 'object' then s -> 'difficulty' else jsonb_build_object('any', n) end) loop
      insert into quizbox_interschool.paper_questions(paper_id, position, source_question_id, source_version, subject_node_id, difficulty, question_text, options, correct_index, explanation)
      select paper, pos + row_number() over (), x.id, x.version, subject, x.difficulty, x.question_text,
             case when upper(coalesce(x.answer_type, '')) = 'TRUE_FALSE' then jsonb_build_array(x.option_a, x.option_b) else jsonb_build_array(x.option_a, x.option_b, x.option_c, x.option_d) end,
             ascii(upper(x.correct_answer)) - 65, x.explanation
        from (select cand.* from (
                select q.id, q.version, p.difficulty, q.question_text, q.answer_type, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.explanation
                  from quizbox_interschool.pool(p_levels, subject, nodes) p join public.questions q on q.id = p.question_id
                 where (d = 'any' or p.difficulty = d)
                   -- a question already used in any paper of this division is not repeated
                   and not exists (select 1 from quizbox_interschool.paper_questions pq join quizbox_interschool.papers pp on pp.id = pq.paper_id join quizbox_interschool.rounds r on r.id = pp.round_id
                                    where r.division_id = (select r2.division_id from quizbox_interschool.rounds r2 where r2.id = p_round) and pq.source_question_id = q.id)
                 order by random() limit need * 3 + 30) cand
              -- the full availability rule (approved sources, market) is checked on the short list only
              where (select public.qb_question_is_available(q2) from public.questions q2 where q2.id = cand.id)
              limit need) x;
      get diagnostics need = row_count;
      pos := pos + need; got := got + need;
    end loop;
    if got < n then raise exception 'IS_NOT_ENOUGH_QUESTIONS' using errcode = '55000', detail = 'questions already used in other rounds of this division'; end if;
  end loop;
  return paper;
end $fn$;

alter table quizbox_interschool.papers drop column if exists series_repeats;
delete from public.platform_settings where scope_type = 'global' and key = 'flags.interschool_series_fresh';
commit;
notify pgrst, 'reload schema';
