# Competition submission and scale contract

This slice preserves the two learner experiences:

- **Practice** uses `qb_save_practice_response` for immediate, server-authoritative feedback.
- **Competition/assessment** buffers answers in the browser and sends bounded batches through `qb_save_responses_batch`.

The batch writer is authoritative for ownership, attempt status, expiry and question membership. It rejects duplicate question entries in one batch and upserts by `(attempt_id, question_id)`, so retries are safe and the newest answer wins.

The final `qb_complete_attempt` call remains the submission boundary. It must be called only after the queue reports that no answers remain unsaved. Grading and ranking are separate work from accepting the submission; a later queue/worker slice can move those calculations off the request path without changing the submission contract.

## Pilot limits

The batch size is capped at 100 answers and the browser queue uses a short 150ms coalescing window. The current client still keeps local unsaved answers and retries after reconnect. These limits are deliberately bounded until a Preview load test measures the database and pooler ceilings.

## Fairness rule

The accepted order is the server-side completion timestamp/transaction order. Browser clocks are not used for ranking. A future competition-specific final-submit receipt should expose the accepted server timestamp and an idempotency key.
