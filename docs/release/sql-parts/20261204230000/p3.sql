-- Structure only: what a DRAFT must satisfy. Returns a jsonb array of {code, field}; empty means the shape is right. p is the parameters AFTER the defaults were merged in.
create or replace function quizbox_league.policy_shape_problems(p jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare out jsonb := '[]'::jsonb; k text; allowed text[] := array['schema_version', 'sample_cap', 'coverage_threshold_pct', 'time_floor_seconds', 'time_cap_seconds', 'score_decimals', 'tiebreak_order', 'level_codes', 'required_subjects'] || quizbox_league.policy_extension_keys();
        e jsonb; seen uuid[] := '{}'; u uuid; o text[]; bad boolean;
        cap numeric := quizbox_league.policy_num(p, 'sample_cap'); cov numeric := quizbox_league.policy_num(p, 'coverage_threshold_pct');
        fl numeric := quizbox_league.policy_num(p, 'time_floor_seconds'); tc numeric := quizbox_league.policy_num(p, 'time_cap_seconds'); dec numeric := quizbox_league.policy_num(p, 'score_decimals');
begin
  if p is null or jsonb_typeof(p) <> 'object' then return jsonb_build_array(jsonb_build_object('code', 'PARAMETERS_NOT_AN_OBJECT', 'field', null)); end if;
  for k in select jsonb_object_keys(p) loop
    if not (k = any (allowed)) then out := out || jsonb_build_object('code', 'UNKNOWN_KEY', 'field', k); end if;
  end loop;
  if p -> 'schema_version' is distinct from to_jsonb(1) then out := out || jsonb_build_object('code', 'SCHEMA_VERSION', 'field', 'schema_version'); end if;
  if cap is null or cap <> trunc(cap) or cap not between 1 and 100 then out := out || jsonb_build_object('code', 'SAMPLE_CAP_RANGE', 'field', 'sample_cap'); end if;
  if cov is null or cov <= 0 or cov > 100 then out := out || jsonb_build_object('code', 'COVERAGE_RANGE', 'field', 'coverage_threshold_pct'); end if;
  if fl is null or fl <> trunc(fl) or fl < 0 then out := out || jsonb_build_object('code', 'TIME_FLOOR_RANGE', 'field', 'time_floor_seconds'); end if;
  if tc is null or tc <> trunc(tc) or tc not between 1 and 3600 then out := out || jsonb_build_object('code', 'TIME_CAP_RANGE', 'field', 'time_cap_seconds'); end if;
  if fl is not null and tc is not null and fl > tc then out := out || jsonb_build_object('code', 'TIME_FLOOR_ABOVE_CAP', 'field', 'time_floor_seconds'); end if;
  if dec is null or dec <> trunc(dec) or dec not between 0 and 4 then out := out || jsonb_build_object('code', 'SCORE_DECIMALS_RANGE', 'field', 'score_decimals'); end if;
  -- the tie-break order: a permutation of the four keys with SCORE first
  if jsonb_typeof(p -> 'tiebreak_order') is distinct from 'array' then out := out || jsonb_build_object('code', 'TIEBREAK_NOT_A_LIST', 'field', 'tiebreak_order');
  else
    select array_agg(x order by ord) into o from jsonb_array_elements_text(p -> 'tiebreak_order') with ordinality t(x, ord);
    if o is null or (select count(distinct x) from unnest(o) x) <> 4 or not (o <@ array['SCORE', 'MEAN_TIME', 'COMPLETION_DATE', 'SHARED_RANK']) then out := out || jsonb_build_object('code', 'TIEBREAK_NOT_A_PERMUTATION', 'field', 'tiebreak_order');
    elsif o[1] <> 'SCORE' then out := out || jsonb_build_object('code', 'TIEBREAK_SCORE_FIRST', 'field', 'tiebreak_order');
    end if;
  end if;
  -- optional until approval, but if present they must be well formed
  if p ? 'level_codes' then
    if jsonb_typeof(p -> 'level_codes') <> 'array' then out := out || jsonb_build_object('code', 'LEVEL_CODES_SHAPE', 'field', 'level_codes');
    elsif jsonb_array_length(p -> 'level_codes') = 0 or exists (select 1 from jsonb_array_elements(p -> 'level_codes') x where jsonb_typeof(x) <> 'string')
          or (select count(distinct x) from jsonb_array_elements_text(p -> 'level_codes') x) <> jsonb_array_length(p -> 'level_codes') then out := out || jsonb_build_object('code', 'LEVEL_CODES_SHAPE', 'field', 'level_codes');
    end if;
  end if;
  if p ? 'required_subjects' then
    if jsonb_typeof(p -> 'required_subjects') <> 'array' or jsonb_array_length(p -> 'required_subjects') = 0 then out := out || jsonb_build_object('code', 'SUBJECTS_SHAPE', 'field', 'required_subjects');
    else
      for e in select x from jsonb_array_elements(p -> 'required_subjects') x loop
        bad := case when jsonb_typeof(e) <> 'object' then true
                    else exists (select 1 from jsonb_object_keys(e) kk where kk not in ('subject_node_id', 'weight'))
                         or (e ->> 'subject_node_id') is null or (e ->> 'subject_node_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                         or quizbox_league.policy_num(e, 'weight') is null or quizbox_league.policy_num(e, 'weight') <= 0 or quizbox_league.policy_num(e, 'weight') > 100 end;
        if bad then out := out || jsonb_build_object('code', 'SUBJECT_ENTRY_SHAPE', 'field', 'required_subjects'); continue; end if;
        u := (e ->> 'subject_node_id')::uuid;
        if u = any (seen) then out := out || jsonb_build_object('code', 'SUBJECT_DUPLICATE', 'field', 'required_subjects'); end if;
        seen := seen || u;
      end loop;
    end if;
  end if;
  return out || quizbox_league.policy_extension_problems(p);
end $fn$;
