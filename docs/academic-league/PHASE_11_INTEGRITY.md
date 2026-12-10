# Phase 11: integrity and disputes (migration M9, OFF)

Plan sections 19, 19.2 and Phase 11; risk R-16. The rules are in `ALGORITHM_GUIDE.md` section 11.2V; the defaults below are decision **OD-32** and await the owner.

## What ships

- Migration `20261212010000_league_integrity.sql`, rollback `supabase/rollback/league_integrity.sql`, switch `flags.league_integrity_v1` (seeded false; also needs `flags.league_hierarchy` and `flags.league_evidence_ledger`).
- Six private append-only tables: `result_flag_events`, `integrity_holds`, `integrity_hold_releases`, `disputes`, `dispute_decisions`, `integrity_audit`.
- Administrator functions: `league_integrity_queue`, `_dispute`, `_trail`, `_flag_result`, `_hold_place`, `_hold_release`, `_dispute_decide`.
- Learner and consented guardian functions: `league_review_targets`, `league_review_status`, `league_review_open`.
- Triggers on four existing tables (holds on badge issue and on leaderboard approval and publication; the trail of ledger status, badge and publication decisions). They do nothing while the switch is off.
- Screens (second pull request): `/admin/league/integrity`, linked from Academic League setup; `/student/review` and `/parent/review`, in the side menu only while the switch is on. The parent screen lists the linked learners who allow progress viewing; the database still refuses a link that is not a consented guardian one.

It extends and does not replace: a ledger row is still flagged and decided only with `league_ledger_set_status`, a badge is still revoked only with `league_badge_revoke`, a result is still corrected only by a new revision with a reason.

## Defaults chosen (OD-32)

| Question | Default taken |
|---|---|
| What can be flagged | Ledger rows (existing status events) and stored results (new events). **Nothing is flagged automatically**: no pattern or speed detector exists |
| What a flag does | Nothing to any figure and it blocks nothing; it puts the item in the queue. (A `FLAGGED` or `EXCLUDED` **ledger row** already affects counting under OD-21 and OD-24) |
| What a hold blocks | Issuing a new badge to the held learner; approving or publishing a leaderboard snapshot that has a row of that learner. The whole snapshot is refused: nobody is silently dropped from a ranking |
| What a hold does **not** do | It does not withdraw a badge already issued or a leaderboard already published (revoke the badge, or publish a new snapshot once the matter is settled; there is no tool to take a published snapshot down by itself), and does not stop a result being worked out or corrected |
| Reach of a hold | Learner hold: every term and index. Result hold: that result's term and index. Badge hold: that badge's term. A badge with no term is blocked by any hold on the learner; a result or badge hold with no known term covers all |
| Flag off | Holds are not enforced while the switch is off; the records stay |
| Who may place and release a hold | Any platform administrator, with a reason of 10 to 500 characters. No second administrator is needed |
| Who may ask for a review | The learner, or a **guardian** link that is active, in its dates, consented (`granted` or `not_required`) and allowed to view progress. Sponsor and school links, teachers and administrators cannot ask for someone else |
| What may be asked about | The learner's own badges (including revoked ones), and the latest official stored result of a finished term or one shown on a published leaderboard. Single answers cannot yet be disputed |
| Time limit | None |
| Volume limits | One open request per result or badge; at most five open per learner. After a decision the same thing may be asked about again |
| Who decides | A platform administrator who is not the learner, the person who asked, or a consented guardian of the learner |
| What a decision does | It is recorded (`UPHELD` or `REJECTED`, internal reason). **It changes no result, badge or hold**; the administrator makes any correction with the existing tools. A later decision is a new row and the latest is the outcome |
| What the learner and guardian see | The subject (index or badge name and term), their own words, `OPEN`/`UPHELD`/`REJECTED`, and the optional message the administrator wrote for them. Never the internal reason, a flag, a hold, who decided, or anything about another learner |
| Notifications and response deadlines | None |
| Retention | Records are kept for as long as the learner's account exists and are deleted with it, as the ledger is |

## Open questions for the owner

1. Is "a hold does not take down what is already public" acceptable, or is a "withdraw snapshot" tool needed before publication is switched on?
2. Should a request have a deadline for asking, and a deadline for answering?
3. Should a second administrator be required to release a hold or to uphold a request?
4. Should an upheld request be allowed to carry out the correction itself?
5. Answer-key disputes (plan 19.2: apply a correction to every affected learner) are **not** built. They need a correction path for ledger evidence.

## Not verified

Only isolated PostgreSQL with stand-in application tables; nothing applied to Preview or Production; no browser check. Concurrent placing of a hold and issuing of a badge for the same learner was not tested and is not locked on the issue side. The queue's cost with many rows is unmeasured.

## Defect found on the way (not fixed here)

`league_badge_qualify_preview` (migration `20261208020000`) declares a variable named like the column `scope`. Under PostgreSQL's default setting every call fails with `column reference "scope" is ambiguous`, so `league_badge_issue`, which calls it, cannot issue a badge. The test of this migration relaxes the setting for that one call, with a comment. It needs its own fix.
