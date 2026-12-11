-- Pictures for guides whose words are unchanged: placed under the title, once, and only where nobody has edited the guide.

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The Assignments page](/help-images/teacher-assignments.webp)' || chr(10))
where slug = 'create-an-assignment' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The Young learners page](/help-images/teacher-young-learners.webp)' || chr(10))
where slug = 'add-young-learners' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The Give work page in the family workspace](/help-images/family-give-work.webp)' || chr(10))
where slug = 'give-work-to-children' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The family workspace](/help-images/family-home.webp)' || chr(10))
where slug = 'family-workspace-start' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![Coins and wallet in the family workspace](/help-images/family-coins.webp)' || chr(10))
where slug = 'pay-for-children' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The learner Progress page](/help-images/student-progress.webp)' || chr(10))
where slug = 'results-and-progress' and updated_by is null and body not like '%/help-images/%';


notify pgrst, 'reload schema';
