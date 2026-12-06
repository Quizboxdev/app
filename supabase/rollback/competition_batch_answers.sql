begin;
drop function if exists public.qb_save_responses_batch(uuid, jsonb);
commit;
notify pgrst, 'reload schema';
