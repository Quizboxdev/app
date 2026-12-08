# Phase 07 badge registry contract

This package turns the Phase 06 visual contract into a controlled registry without activating public awards.

## Qualification gate

An award is eligible only when all of the following are true:

- the scope is one of `CLASS`, `SCHOOL`, `REGION`, `NATIONAL_SUBJECT` or `NATIONAL_OVERALL`;
- the rank is in the award band (1–40);
- the eligible cohort meets the definition's minimum (10 by default);
- the source ranking status is `FINALIZED`;
- the issuance, design, ranking-contract and stored-results flags are enabled;
- the database caller is a platform administrator.

Unranked, contender, provisional and too-small results are reported as ineligible; they never create a permanent award.

## Registry guarantees

Each award stores the recipient, definition/material, exact rank, cumulative colour state, championship stars, cohort, market and hierarchy context, scoring policy version, ranking snapshot reference, period, artwork version and verification status. The unique recipient/definition/snapshot key makes reprocessing idempotent. Event rows are append-only and every issue/revoke is also sent to the existing audit ledger.

Historical awards are not changed when a live rank declines. Revocation is an explicit administrator action with a reason. Public verification and learner-facing display remain later consent and publication work.
