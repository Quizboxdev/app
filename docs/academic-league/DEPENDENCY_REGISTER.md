# Dependency register

Things the programme needs that are not under the agent's control, or that must exist before a phase can start. Owner = who can resolve it. Status as of 2026-12-03.

| ID | Dependency | Needed by | Owner | Status |
|---|---|---|---|---|
| D-01 | **Real schema definitions** for tables used but not created in migrations (`question_versions`, `question_banks`, `question_bank_items`, `tenants`, `sponsor_profiles`, `source_documents`, `media_assets`, `assessment_results`, `competition_teams`, `competition_team_members`, `public.competitions`): a read-only schema-only export | Phase 01 | Owner | Open |
| D-02 | **Live schema fingerprint comparison** (Preview and Production versus the migration chain) via `docs/release/`; confirms RLS is on everywhere the static scan could not prove | Phase 01 | Owner | Open |
| D-03 | **Data availability profiling** with the read-only SQL pack in `DATA_AVAILABILITY_ASSESSMENT.md`, run against a Preview copy or a Production read replica, aggregate output only (no learner rows) | Phase 02 | Owner | Open |
| D-04 | **Authoritative Ghana curriculum and level terminology** (B7 to B9 and SHS1 to SHS3 versus "Basic 7"; band names and cut-offs) | Phase 03, 06 | Owner, curriculum lead | Open (OD-01, OD-02) |
| D-05 | **Brand assets and tokens**: approved Q-Badge artwork or permission to design it; location or creation of `design-system/tokens.json`; font decision (Sora and DM Sans versus the prototype's Lato) | Phase 06 | Owner, designer | Open (OD-03) |
| D-06 | **Test tooling**: choose and approve an end-to-end and accessibility toolchain (Playwright with axe is the common choice) and a load-test tool (k6 or similar) | Phase 08, 12 | Owner | Open. Adding dev dependencies is a recorded decision, and CI runs `npm audit` |
| D-07 | **Production-scale synthetic dataset** for ranking and load tests (plan §22), kept outside the repository | Phase 05, 12 | Agent to generate; owner to host | Not started |
| D-08 | **Legal and consent position** for ranking minors and public alias display (Ghana Data Protection Act context; school and parent consent) | Phase 05, 08 | Owner, legal adviser | Owner decision recorded 2026-12-04 (C-14). The written legal position and its date are **not in the repository**; file it under `docs/` or name where it is kept. Details still open: OD-13 |
| D-09 | **Pilot schools and an academic validation panel** | Phase 13 | Owner | Not started |
| D-10 | **Preview environment** reserved for League migrations, with a migration-apply window the owner controls | Every migration phase | Owner | Exists (per `AGENTS.md`); confirm capacity |
| D-11 | **Fix the date-bound heartbeat test and decide how Windows checkouts handle the CRLF release-kit failure** so the `check` gate means something again (`TEST_REGISTER.md`) | Before any League PR | Owner decides; small PR | Open |
| D-12 | `pg_cron` availability on the hosted database (stats refresh skips it if absent) | Phase 05 | Owner | Unknown |
| D-13 | Open pull requests touching the same files (check at each PR, per `AGENTS.md` §2) | Every PR | Agent | Recurring |
| D-14 | **Scheduled-UX port branch** `feat/scheduled-ux-layer` (commit `cb2589f1`): local only, not pushed. Provides heatmap and calendar primitives the dashboards will reuse | Phase 04, 09 | Owner approves push or PR | Open |

## Technical dependencies between phases

Phase 01 (hierarchy) precedes Phase 02 (ledger) because the ledger snapshots institution and enrolment. Phase 03 (indices) needs the ledger. Phase 05 (rankings) needs Phases 01 to 03. Phase 07 (badges) needs 05. Phase 06 (visual design) can run in parallel with 02 to 05 because it touches assets, not data. Phases 08 to 10 need 05 to 07. Phase 11 hardens 05 to 10. Phases 12 to 14 are validation and release.

External services already in the stack (Supabase, Vercel, Paystack, Resend, web-push) need no new accounts for the League. No new runtime services are proposed.
