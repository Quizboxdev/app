-- QuizBox Academic League, Phase 06: administrator-only Q-Badge design fixtures.
-- This flag gates marked placeholders only. It issues no badges and writes no learner data.
begin;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_badge_design_v1', 'false', 'Academic League: administrator Q-Badge design fixtures (marked placeholders only)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_badge_design_v1' and scope_type = 'global');

commit;
