# Phase 08: published leaderboard foundation (OFF)

This package establishes the safe boundary between administrator ranking results and a future public Academic League board.

## What ships

- `quizbox_league.public_leaderboard_snapshots` and `public_leaderboard_rows` are private, immutable-in-practice projections. They are not live views over `index_results` and have no client table grants.
- `league_publication_prepare` selects the latest official result for a verified enrolment, filters minors to `learner_consent.status = 'granted'`, requires a cohort of at least ten, and stores only Top 40 ranking positions (including every tied row at the position-40 boundary).
- An administrator must call `league_publication_approve`, then `league_publication_publish`. Publishing retires the prior snapshot for the same market, period, level and category.
- `league_public_markets`, `league_public_leaderboard` and `league_public_my_rank` are the only public readers. They expose display name, rank, value, tie state, rank movement (against the previous published snapshot) and badge code; no learner id, school, class, email, raw evidence or private result document is returned.
- `/league` provides market, academic-level and category filters, Top 40/Elite 10 treatment, empty/loading/error states, URL-preserved filters and the signed-in learner's published rank when present.

The `flags.league_public_leaderboard_v1` switch is seeded false and the public readers fail closed until it is enabled. The owner must complete the written legal position and the remaining OD-13 consent details before enabling it in any hosted environment. This migration has not been applied by the agent.

## Deliberate limits

The stored results currently contain aggregate indices, so categories map to QMI, QPI, QCI and QCOI. Rising Stars/growth and subject-specific boards are not fabricated by this package; they remain later work once a comparable-baseline and subject-result contract exists. A learner absent from the previous snapshot has no invented movement value.

## The publication screen (2026-12-10)

`/admin/league/publication` prepares, previews, approves and publishes. It needs migration `20261211020000_league_publication_admin_reads` (apply Preview first, then compare fingerprints). It adds no refusal of its own beyond a confirmation tick before publishing.

**Owner decisions open:** whether approval needs a second administrator; how a published board is taken down or re-checked; and whether minors may appear publicly at all.
