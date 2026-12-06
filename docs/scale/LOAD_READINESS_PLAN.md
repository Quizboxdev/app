# QuizBox competition load-readiness plan

This plan turns the batching change into an evidence-based capacity gate. It separates
the number of accounts in the system from the number of learners active at the same
time; the latter determines the request burst and database pool requirement.

## Capacity model

The first Ghana scenario is:

| Workload | Population | Peak behavior |
|---|---:|---|
| 50 schools × 1,000 learners | 50,000 learners | assignment reads and answer saves |
| 200 parents × 600 children | 120,000 relationships | roster and progress reads, spread over a day |
| Alumni challenges | 500 learners × school × level | synchronized starts/submits by event |
| Sponsor campaigns | 20 × 1,000 seats | registration bursts, then normal attempts |

The planning number is therefore the largest synchronized event, not the sum of all
accounts. A five-market launch initially multiplies data and background work by five,
but should not multiply one shared competition's write burst: each market is an
independent tenant/partition of the workload.

## Required test stages

Run the stages in order. Do not run a production load test.

1. **Local correctness baseline** — run
   `scripts/readiness/run-local-competition-load.ps1 -PgBin <local PostgreSQL bin>` on a
   throwaway PostgreSQL instance. This invokes `scripts/interschool/concurrency_test.py`
   and proves capacity, wait-list, duplicate-device,
   and submission invariants under 100 database connections.
2. **Preview smoke** — apply the approved migration through the owner's release process,
   run the December readiness gate, and verify the schema fingerprint before sending
   synthetic traffic.
3. **Preview burst** — use synthetic accounts and one competition per test. Start at
   100 concurrent learners, then 250, 500, 1,000, 2,000, and 5,000. Each learner saves
   a 20-question paper in batches of 25, then submits once. Hold each tier for five
   minutes and allow ten minutes for result finalisation.
4. **Market isolation** — repeat the 1,000-learner tier in five separate market keys.
   Verify that a busy market does not increase p95 latency or error rate for another.

Synthetic users must be clearly marked and all test data must be removable. Capture the
deployment SHA, migration fingerprint, Supabase plan, pooler mode, test start/end times,
and client region with every run.

## Acceptance thresholds

The tier passes only when all thresholds hold for the full five-minute window:

| Signal | Target | Stop condition |
|---|---:|---:|
| Batch-save API p95 | ≤ 750 ms | > 1,500 ms for 2 minutes |
| Batch-save API p99 | ≤ 2,000 ms | > 5,000 ms |
| Submit API p95 | ≤ 1,000 ms | > 2,000 ms |
| HTTP 5xx / RPC failures | < 0.5% | ≥ 1% |
| Pooler/database saturation | < 70% | ≥ 85% |
| Queue oldest unsaved batch | < 5 s | ≥ 30 s |
| Finalisation completion | < 10 min after close | > 15 min |
| Duplicate final submissions | 0 | any |
| Accepted ordering | server timestamp/transaction order | any client-clock ordering |

If a tier fails, stop increasing concurrency, retain the evidence, and fix the
narrowest bottleneck first (client burst, pooler, database function, or grading worker).

## Current evidence and gap

`docs/interschool/CONCURRENCY_RESULTS.md` records a local run with 100 connections,
1,200 learners, and no invariant failures. Those figures are a database-only baseline;
they do not prove hosted Preview capacity. The new competition batch RPC has isolated SQL
coverage, but a hosted Preview burst is still outstanding.

## Release decision

Do not advertise a five-market synchronized competition until the 5,000-learner Preview
tier passes, or the owner has explicitly approved a lower event cap. If the cap is lower,
enforce it at competition creation and publish the cap in the operator runbook.

The next implementation slice after this evidence gate is asynchronous grading/result
materialisation. Submission acceptance should remain a short transaction; ranking,
certificates, notifications, and exports should consume a durable job/outbox after the
accepted submission boundary.
