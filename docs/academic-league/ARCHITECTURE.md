# Architecture map: existing system and League integration points

Evidence base and limits: see `EXISTING_SYSTEM_AUDIT.md`. This is a static map from the repository at `890697a5`, not a runtime trace.

## 1. Existing system (as read from the repository)

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js 15 pages and components\napp/(public), app/(app)]
  end
  subgraph Vercel
    MW[middleware.ts\nserver guard only if QB_SERVER_GUARD=on]
    API[53 API route handlers\napp/api/*]
    CRON[Crons: managed erasure weekly,\ninter-school daily]
  end
  subgraph Supabase
    AUTH[Auth]
    PGRST[PostgREST Data API\nschema public only]
    subgraph Postgres
      PUB[(public: 162 tables\nlearning, curriculum, accounts)]
      COMP[(quizbox_competition)]
      INTER[(quizbox_interschool)]
      FACT[(quizbox_factory / sources / sme / stats / private)]
      FN[[951 functions, 924 SECURITY DEFINER]]
    end
  end
  UI -->|JWT| PGRST --> PUB
  UI -->|RPC| FN
  FN --> PUB & COMP & INTER & FACT
  UI --> API --> FN
  CRON --> API
  UI --> MW
  AUTH --- UI
```

Key properties **[verified]**: the browser never writes scores; correctness and marks are computed by SQL; roles come from server RPCs; internal schemas are closed to the Data API and reached only through `SECURITY DEFINER` functions; migrations are applied by the owner.

## 2. Where League data would enter

```mermaid
flowchart TB
  P[Practice and assignments\nresponses -> learning_events] --> L
  C[Challenges\nchallenge_responses] --> L
  S[Sponsor competitions\nparticipations] --> L
  I[Inter-school sittings\nanswers jsonb] --> L
  M[Mock exams] --> L
  L[(Unified evidence ledger\nNEW, append-only)] --> X[Indices QMI QPI QCI QCOI QGI\nNEW, versioned policy]
  X --> R[Ranking cohorts and snapshots\nNEW]
  X --> D[Curriculum mastery and deficiency\nextends mastery_records pattern]
  R --> B[Badge engine and registry\nextends user_badges and certificates pattern]
  R & D & B --> UIx[League UI\nboards, dashboards, cabinet, verify]
```

Items marked NEW do not exist. Everything else is reuse or extension (`GAP_ANALYSIS.md`).

## 3. Integration constraints

1. **Flags.** Every League surface and write path sits behind `flags.league_*` defaulting off (`AGENTS.md` §6).
2. **Authorisation in the database.** Guardian, teacher, school and admin visibility rules are enforced by RLS and function checks, reusing `account_relationships`, class and institution membership and `held_roles`.
3. **No write path from the browser** to ledger, policy, ranks or badges.
4. **Existing competition features keep working unchanged** while flags are off; adapters read from them, they do not replace them.
5. **Schema placement** (OD-05): a private `quizbox_league` schema reached through RPCs matches how competition and inter-school are built.
6. **Scheduled refresh.** Snapshot refresh reuses the secret-guarded ops route and Vercel cron pattern; `pg_cron` availability is unconfirmed (D-12).

## 4. Components that already exist and will be reused

See the reuse inventory in `GAP_ANALYSIS.md`.
