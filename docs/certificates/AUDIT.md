# Competition Certificate System: Phase C-01 audit and slice plan

> Revision 2: the owner's design reference (`QuizBox_Certificate_Design_System_Visual_Reference_R01.docx`) is adopted as the visual and branding source of truth. See section 9. It renames the templates and answers part of D3, D4, D6 and D7.

Status: proposal for the owner. Nothing here is built. Audited against `origin/main` at `4e2187a7` (5 December 2026).
Scope read: migrations, `lib/`, `app/`, `components/`, `package.json`, `vercel.json`, open pull requests. Not read: the live Preview or Production databases, so every statement about data is about the schema in the repository.

## 1. Headline finding: a certificate system already exists for inter-school competitions

The spec reads as greenfield. It is not. Migration `20261126140000_interschool_awards.sql` already ships, behind `flags.interschool_certificates` (default off):

| Piece | What exists today | File |
|---|---|---|
| Table | `quizbox_interschool.certificates` (kind PARTICIPATION / FINALIST / WINNER / CHAMPION_SCHOOL, name and school snapshots, unique `QBC-` code, `issued_by`, `revoked_at`, `revoke_reason`, uniqueness per division, kind and user) | migration above |
| Issuing | `public.interschool_issue_certificates(competition)`: requires competition `COMPLETED` (every round finalised) and no OPEN dispute; idempotent (`on conflict do nothing`); notifies learners | migration above |
| Revoke | `public.interschool_revoke_certificate(code, reason)`, admin only, reason of 5+ characters, audited | migration above |
| Learner list | `public.interschool_my_certificates()` | migration above |
| Verification | `public.interschool_verify_certificate(code)`; public page `/verify/[code]`; managed (under 13) learners shown by short name | `app/(public)/verify/[code]/page.tsx` |
| Display | Printable HTML page with a QR code; the learner uses "Save as PDF" from the print dialog | `app/(app)/interschool/certificates/[code]/page.tsx` |

What it lacks compared with the spec: placement ranks (it only knows rank 1 as WINNER), 2nd/3rd, templates, sponsor co-branding, wording variants, versions and supersede, a status other than revoked, event log, rendering to PDF or PNG, bulk ZIP, background generation, and any link to the **sponsor-hosted** competition engine (`quizbox_competition`).

**Decision for the owner (D1)**: build the new system as the single certificate engine and migrate the inter-school flow onto it, or keep inter-school as is and build a second engine. This audit recommends the former, because two certificate tables and two `/verify` semantics would be the "parallel system" the brief forbids. To stay safe, the plan below does **not** alter or drop `quizbox_interschool.certificates`; the new engine reads it, and inter-school moves over only in a late, separate slice, behind its own flag.

## 2. Competition and results data (what certificates read from)

There are three competition-like sources. Only the first two produce ranked results.

1. **Sponsor competitions**, schema `quizbox_competition` (migrations `20261002220000`, `...250000`). `drafts` (competition, sponsor), `snapshots` (immutable published version), `registrations`, `participations`, `official_results` (immutable, `score`, `percentage`, `duration_seconds`, `rank_eligible`) and `leaderboard` (`competition_id, participant_id, rank`). All tables have row-level security on and no grants to browser roles ("fail-closed", authenticated adapters are a separate activation gate). **There is no explicit "results locked", "results approved" or "dispute window" state** here. A leaderboard row exists or it does not. The spec's trigger ("only after results are locked and the dispute window closed") therefore has nothing to hang on for this source. See D2.
2. **Inter-school competitions**, schema `quizbox_interschool` (`20261126100000` to `...140000`). Rich lifecycle: rounds have `finalised_at`, competition `status = COMPLETED` once every round is finalised, `disputes` with `OPEN` status and a 7-day window (`IS_DISPUTE_WINDOW_CLOSED` is enforced when raising), audited `adjustments`, `round_results.rank`, `school_results.rank`. This source already has the lock semantics the spec wants. Sponsor name and logo are columns on `competitions` (`sponsor_name`, `sponsor_logo_url`, https or `/` path only, at most 500 characters).
3. **Challenges**, `public.challenge_campaigns` and friends (`20261021100000`, `...22100000`). Prize UI exists (`components/challenges/PrizesPanel.tsx`). Not audited for ranks; out of the first slices unless the owner says otherwise.
4. **Academic League**, `quizbox_league` (index results, hierarchy). Belongs to another programme and is not touched. Open question D5 asks whether league standings should ever produce certificates.

There is no module named "Q-Badge" in the code. The nearest things are `public.badge_definitions` / `public.user_badges` (core foundation) and a Q-insignia pilot in another contributor's worktree (`codex/release-v02-subject-images`). The certificate system will not depend on either.

## 3. Reusable infrastructure already present

| Need | Already in the repo | Gap |
|---|---|---|
| QR codes | `qrcode` 1.5.x in `package.json`; `components/interschool/Qr.tsx` renders server-side SVG | none; reuse |
| ZIP | `jszip` 3.10.x; `lib/uploads/zip-guard.ts` (reading untrusted zips) | writing a ZIP of PDFs is new, library is there |
| Raster | `sharp` 0.35.5 | none; PNG previews |
| **PDF generation** | **None.** `pdf-parse` only reads PDFs; `lib/pdf.ts` is extraction. The only "PDF" a learner gets is browser print of an HTML page | Needs a decision (D3) |
| Fonts | `public/fonts`: Sora, DM Sans (latin and latin-ext woff2) | Certificate typography (a serif face for Prestige and Royal) needs a licence-clean font, see D3 |
| Logo | `public/logo.jpg` (raster); `public/brand/` | The spec asks for vector or high-resolution logo; a JPG will look soft when embossed. Owner to supply an SVG (D6) |
| Storage | Buckets exist in migrations: `marketing-posts` (public read, server-only writes), `competition-sources` (private). Pattern: skipped when `storage.buckets` is absent | New private bucket for rendered certificates and a sponsor-logo path. Sponsor logos today are plain URLs in `sponsor_logo_url` |
| Sponsor management | `quizbox_competition.sponsor_organizations`, `organization_members`; inter-school `sponsor_name` / `sponsor_logo_url`. No sponsor tagline, category or logo upload | Co-brand fields are new (additive columns on the new settings table, not on existing ones) |
| Background jobs | Vercel cron only: `vercel.json` has two daily schedules (`managed-erasure`, `interschool`), routes guarded by `lib/cron/auth.ts` (`CRON_SECRET`). `quizbox_competition.generation_jobs` is a question-generation job table, not reusable | No queue. A certificate job table plus a cron-driven drain is the fit (a worker claims rows with `for update skip locked`, the pattern already used in `interschool_send_reminders`) |
| Email | `lib/email/send.ts`: plain text via Resend, server only, no attachments | Attachment or link emails are out of scope for the first slices; the learner gets an in-app notification (as inter-school does) and a download link |
| Flags | `platform_settings` key `flags.<name>`; registered in `lib/core/config.ts` and `lib/admin/feature-switches.ts` | Add `flags.certificates` (and sub-flags) default off |
| Tests on isolated Postgres | `lib/core/interschool-sql.test.ts`, `interschool-fixture.ts` | reuse the fixture style for the new migration |
| Release kit | `scripts/release/make_release_kit.py` | must be regenerated with each migration (AGENTS.md section 5) |

## 4. Proposed architecture (summary)

- **One engine, source adapters.** A `certificate_source` abstraction reads "locked, ranked results" from either `quizbox_interschool` (rounds finalised, no open dispute) or `quizbox_competition` (leaderboard once a lock marker exists, D2). Ranking logic is never recomputed; the engine only reads ranks that already exist.
- **Templates are code, not data.** Four React/SVG template components keyed by a `code` column. The `certificate_templates` table stores metadata (name, code, active, defaults, preview asset). Wording comes from a closed catalogue of approved variants keyed by id; user-supplied values (names, school, sponsor) are escaped text only, never HTML. Sponsor logos are fetched by the server, type-checked (PNG, JPEG, SVG sanitised or rasterised) and embedded, never hot-linked.
- **Rendering.** A single layout produces HTML and SVG; PDF is produced from the same layout. PNG from SVG through `sharp`. QR is vector in the PDF.
- **Data model** (additive, new tables in a new `quizbox_certificates` schema, row-level security on, no browser grants, access only through `security definer` functions, as inter-school does): `certificate_templates`, `competition_certificate_settings`, `certificates` (immutable snapshot of what was printed; `revision_number`, `superseded_by`, `status` in pending / rendering / completed / failed / superseded / revoked), `certificate_events` (append-only, trigger rejects update and delete, like `quizbox_competition.reject_mutation`), plus `certificate_jobs` for the cron drain.
- **Verification page** shows only: participant name (short name for managed learners, as today), competition title, certificate type, position, issue date, sponsor if any, and validity (valid / superseded with a pointer to nothing personal / revoked). No school, class, email, score or ids.

## 5. Proposed slices (each its own pull request, all flagged off)

| Slice | Content | Migration | Notes |
|---|---|---|---|
| C-01 | This audit | none | docs only |
| C-02 | Design contract and four templates, built against the adopted design reference (section 9): per-element layout contract (mm), `DESIGN_TOKENS.json`, template registry, approved wording catalogue, four React/SVG templates (`QBX-CERT-01` to `-04`), an admin-only fixture gallery and snapshot tests of the rendered SVG over the 32-configuration matrix. No database. | none | Can start with placeholder logo, colours and signatories (section 9); official assets are owner inputs |
| C-03 | Data model, flags, settings and settings functions, rollback, isolated-Postgres test | yes | Owner applies |
| C-04 | Rendering service (HTML, SVG, PNG, PDF, QR), private storage bucket, template previews | maybe (bucket) | Depends on D3 |
| C-05 | Issuance: source adapters, rule engine (top 3 placement, participation per settings), job table plus cron drain, regenerate / supersede, duplicate prevention | yes | Depends on D1, D2 |
| C-06 | Public verification, admin dashboard, bulk ZIP, learner "My Certificates", revoke and reissue UI | yes (read functions) | Depends on C-05 |
| C-07 | Test hardening, completion report, sponsor and administrator guide | none | |
| C-08 (optional) | Move inter-school onto the new engine and retire its own rendering page | yes | Only with owner sign-off (D1); old table stays |

## 6. Decisions the owner must make

| # | Decision | Recommendation |
|---|---|---|
| D1 | One engine (inter-school migrates later) or two? | One engine; old table untouched until C-08 |
| D2 | Sponsor competitions have no "results locked / approved / dispute closed" state. Add a small additive lock marker (`results_locked_at`, `locked_by`, `dispute_closes_at`) in the sponsor competition schema, or treat the leaderboard as final? | Add the marker, in C-03 or C-05; certificates never issue from an unlocked leaderboard |
| D3 | PDF approach. Options: (a) add a pure-JS PDF library such as `pdf-lib` plus `fontkit` (small, runs on Vercel, vector output and embedded fonts, templates must be written as drawing code, so SVG and PDF are two renderers to keep in step); (b) headless Chromium (a single HTML layout, but heavy on Vercel, cold starts, memory, a new dependency class); (c) keep browser print only (no server PDF, so no bulk ZIP of PDFs, no 300 DPI guarantee). | (a). Adds one runtime dependency; needs approval because AGENTS.md treats dependencies as reviewed items |
| D4 | Fonts. Prestige and Royal need a serif display face. Which licence-clean fonts may be bundled (for example an open-licence serif from Google Fonts)? | Owner picks; one serif plus existing DM Sans |
| D5 | Should Academic League standings ever produce certificates? | Not in this programme |
| D6 | Supply QuizBox logo as SVG (or a 2000 px+ PNG). `public/logo.jpg` will not emboss cleanly | Supply SVG before C-02 |
| D7 | Official signatory names and titles, issuing-body wording, and the verification domain (the QR encodes an absolute URL, for example `https://<production domain>/verify/<code>`) | Owner supplies |
| D8 | Participation certificates: default off or on when a competition enables certificates? Placement certificates always for top three when enabled | Default off, explicit per competition |
| D9 | Ties: two participants on the same rank. Both get that placement, or follow the leaderboard's tie-break? The audit found `leaderboard.rank` is an integer with no tie rule documented | Use the existing rank value as is; two rank-1 rows both get FIRST PLACE; document it |
| D10 | Learner privacy and age: managed (under 13) learners' certificates, school name on the certificate, and whether a learner may hide their certificate from public verification | Keep the existing rule (short name for managed learners); school printed on the certificate but never on the verify page |
| D11 | Email delivery of certificates (attachment or link), WhatsApp-ready images | Out of scope until a provider with attachments is chosen; in-app notification plus download first |
| D12 | Overlap with another contributor: `codex/dynamic-subject-and-sponsor-images` (sponsor imagery) | Check it before C-02/C-04 so sponsor-logo handling is shared, not duplicated |

## 7. Risks

- **Names are learner data.** Certificates snapshot the name at issue time; a name correction creates a new revision and supersedes the old one, never edits it. Every change is an event.
- **Hot-linked sponsor logos** can change after issue. The engine copies the logo bytes into private storage at issue time and records its checksum.
- **Large batches** on a daily cron may be slow. The job table lets an admin trigger a drain, and rows are claimed in small batches.
- **Disk and build cost** of adding a PDF library on Vercel; verified only by a production build, which a docs PR does not exercise.

## 8. What this audit did not verify

- No live database was queried; Preview and Production state is unknown.
- Whether `quizbox_competition` has any activated adapter for results beyond the migrations (its comments say activation is a separate gate).
- `lib/api` and UI for sponsor workspaces were skimmed, not traced end to end.
- Nothing was run in a browser; no screens were looked at.
- Open-PR overlap: only one other pull request was open when checked ([#185](https://github.com/Quizboxdev/app/pull/185), release-kit files); it does not touch these files.

## 9. Design reference adopted (revision 2)

Source: `QuizBox_Certificate_Design_System_Visual_Reference_R01.docx` (owner-supplied, R01, "conceptual specification; not a released credential"). Its text, including Appendices A to C, was read in full. Its 33 artwork images were extracted but not individually inspected for this revision; the layout contract in C-02 will be written from the text and then compared against the artwork.

### 9.1 What is adopted

- **Templates and codes** replace the earlier names: `QBX-CERT-01` Prestige Classic, `QBX-CERT-02` Modern Scholar, `QBX-CERT-03` Champions Collection, `QBX-CERT-04` Partnership Honours (earlier: Prestige Classic, Modern Academic, Royal Distinction, Sponsor Flex Co-Branded). All four support every award and both branding modes. The earlier brief's behaviours are kept.
- **Awards**: First = gold, championship seal, three stars; Second = silver or platinum, two stars; Third = bronze or copper, one star. All three are titled CERTIFICATE OF EXCELLENCE with the position labels FIRST PLACE / CHAMPION, SECOND PLACE / FIRST RUNNER-UP, THIRD PLACE / SECOND RUNNER-UP. Participation = CERTIFICATE OF PARTICIPATION, four-colour neutral seal, no stars, no podium numbering. The 3/2/1 stars and exact finishes remain "subject to final product approval" in the reference.
- **Q-Badge separation (section 6 of the reference)**: certificate metals mean podium placement only. They are never rendered as, or described as, leaderboard or Q-Badge scope (gold is not "national mastery", Diamond is not First Place). A verified Q-Badge, if ever shown, is a separate element with its own meaning. The engine will not read `badge_definitions` / `user_badges` in the first slices.
- **Branding**: Mode A (QuizBox Origin) has no sponsor box or wording at all and content reflows; Mode B (Sponsored) shows both logos at original proportions, never cropped, stretched or recoloured, and never implies accreditation or endorsement. Final sponsored issuance is blocked when mandatory sponsor assets are missing.
- **Zones and typography**: five data zones (branding; title and recipient; competition and award; issuance and signatures; verification). The recipient name is the focal point. Names of 15, 35, 60 and 80 characters are test cases; legal names are never truncated, only wrapped and proportionally sized.
- **Production**: A4 landscape 297 x 210 mm, 3 mm bleed where applicable, 12 mm safe area, vector-first (the whole certificate is never rasterised), embedded fonts, sRGB, QR about 25 to 30 mm with quiet zone, grayscale-safe, PNG preview about 3508 x 2480 px.
- **Per-element contract and tokens**: every element gets id, x/y, width, height, alignment, font, size, weight, line height, colour, maximum lines, overflow handling, visibility rule and layer order, plus one machine-readable token file that templates inherit from and override sparingly.
- **32-configuration matrix**: 4 templates x 4 awards x 2 branding modes, each independently previewable, with results recorded and unexecuted tests never reported as passed.
- **Names**: QuizBox Certificate Studio (configuration and preview), QuizBox Credentials (issued certificates), QuizBox Verify (authenticity), QuizBox Academic Passport (permanent collection; out of scope here).
- **Verification wording**: "Verify the authenticity of this certificate through QuizBox Verify." Certificates do not claim to be security printing; the digital emboss and metallic effects are simulations, and the verification registry is what establishes authenticity.
- **Samples** use fictional people and a fictional sponsor ("Demonstration Education Foundation"), clearly marked SAMPLE or DESIGN CONCEPT. Design fixtures and gallery pages must carry the same marking and must never use a real organisation's logo.

### 9.2 Effect on the open decisions

| # | Status | Detail |
|---|---|---|
| D3 PDF approach | Narrowed, still open | The reference requires a server-authoritative, vector-first PDF with embedded fonts, not a screenshot of the preview. Browser print alone (option c) is ruled out. Option (a) pure-JS library with drawing code remains the recommendation; the contract's mm coordinates are exactly what drawing code needs, and SVG, HTML and PDF will be generated from the same contract to avoid drifting copies. Option (b) headless Chromium also satisfies the reference but is heavier on Vercel. Adding a dependency still needs owner approval. |
| D4 Fonts | Answered as a proposal, needs owner confirmation | Formal serif: Cormorant Garamond, Libre Baskerville or Source Serif 4. Support text: Manrope or Inter. The "verified QuizBox brand font" (the repo bundles Sora and DM Sans) is still to be confirmed. The final choice must be licensed for embedding (all candidates above are open-licence families, to be confirmed at integration), and the fonts used are recorded in the design spec. |
| D6 Logo | **Open, owner input** | The reference says the wordmark, Q seal and four accent colours in its samples are placeholders, and the logo must not be redrawn. The official SVG logo and verified colour values are still needed. Until then C-02 will use clearly marked placeholder tokens and an obviously temporary mark that is easy to replace, and nothing will be released. |
| D7 Signatories, issuing body, domain | **Open, owner input** | The reference leaves signatures unsigned, the QR zone a labelled placeholder, and gives no verification endpoint. Signatory names and titles, signature images, and the production verification URL are still needed. Signatures are never fabricated. |
| D8 Participation default | Partly answered | The reference says participation is configurable, and asks the owner to confirm a preset "all eligible, including podium" (podium winners may get both placement and participation certificates when explicitly configured) alongside the organiser-selectable alternatives, and to record the chosen policy before issuance. |
| D13 (new) Participation policy presets | Open | Confirm the preset list: winners only; winners + participation for non-placers; all eligible including podium; participation only above a completion threshold; suppress participation. The chosen preset is stored on the competition settings and logged as an event. |
| D14 (new) Award stars and finishes | Open | Confirm 3/2/1 stars and gold / silver-platinum / bronze-copper finishes. |

D1, D2, D5, D9 to D12 are unchanged by the reference.

### 9.3 Effect on the slice plan

C-02 is now: layout contract and tokens first (documents, JSON, reviewed), then the four React/SVG templates and an admin-only gallery that renders the 32 configurations with sample data, with snapshot tests. It cannot be signed off on brand until D6 is answered; it can be built and reviewed against placeholders. A branded asset manifest and template registry (as listed in section 20 of the reference) will live under `docs/certificates/` and `lib/certificates/`; the reference's separate `quizbox-certificate-design-system/` folder structure is mapped into those paths rather than created as a second top-level tree. Template and award artwork versions are stored on each issued certificate record (C-03).

### 9.4 What this revision did not verify

- The 33 images in the reference were not looked at; no template geometry has been taken from them yet.
- No browser, print or QR-scan check has been done on anything; no template exists yet.
- Font licences were not checked against the actual font files.

## 10. Owner instructions on signatories, sponsor name and logo (revision 3)

### 10.1 D7 answers (apply in C-02)

1. **QuizBox issuing block.** The signatory/issuing block reads **"Quiz Box Solutions"** (spelled exactly so). A blank space is left **above** it carrying the small typed note **"For QuizBox"**. This is typed text, not a signature image.
2. **Sponsored mode.** The sponsor block shows the **name of the sponsor account**, meaning the sponsor organisation's name as held on its account, read dynamically at issue time and snapshotted on the certificate. It is not a free-text field on the certificate. In this repo the account names are `quizbox_competition.sponsor_organizations` (sponsor competitions) and, for inter-school competitions, `competitions.sponsor_name`; the adapters in C-05 map each to the same snapshot field.
3. **No signatures of any kind.** No signature images, no embossed or handwritten signatures, and no script-font imitations. Signatory names and titles are typed text only. This supersedes the reference's "authorized signature image" field and the `competition_certificate_settings` signature fields in the original brief: the settings hold typed names and titles only, and no storage for signature images is built. A second signatory, if configured, is typed text in the same way.

Still open under D7: whether any named individual signatory (name and title) appears besides "Quiz Box Solutions", and the production verification URL.

### 10.2 D6: logo supplied, with conflicts for the owner to resolve

The owner supplied a logo image (`3.webp`: a neon-style Q mark in a diamond, a red QUIZbox wordmark and a tagline ending "Play Learn & Win", on a black background). Findings, from the instruction that accompanied it (the image itself was not opened for this revision):

- It is a **raster of about 1254 x 1254**, not an SVG. The reference requires vector or high-resolution logo handling and no low-quality raster scaling; at A4 landscape 1254 px gives roughly 100 dpi if drawn at 30 mm wide or more than about 80 mm tall, so it will look soft when large, and it cannot be embossed cleanly.
- Its colours (magenta, purple, yellow, green, orange, on black) **differ from the red / yellow / green / blue accents in R01**. The reference says its palette is a placeholder, so the two are in conflict about what the four accent colours are.
- It sits on a **black background**. On an ivory or white certificate it needs either a transparent-background version or a designed dark panel; neither is to be improvised by cropping or recolouring.
- The tagline reads "Play Learn & Win" while the reference and original brief say "Play. Learn. Win."

Rules until the owner resolves this: the logo is **not recoloured, redrawn, cropped or vectorised by tracing**; the image is not committed to the repository by this audit; C-02 keeps a clearly marked placeholder mark behind a single swap point. Decisions needed from the owner:

| # | Decision |
|---|---|
| D6a | Which palette governs the certificates: the logo's neon palette or R01's red / yellow / green / blue? Supply verified values. |
| D6b | Supply the logo as an SVG, or at least a transparent PNG of 3000 px or more, and a version suited to a light background. |
| D6c | Which tagline wording is official: "Play Learn & Win" or "Play. Learn. Win."? |
| D6d | Confirm the file may be committed under `public/` (it becomes public once served). |

### 10.3 What is still open after this revision

D1, D2 (sponsor-competition lock marker), D3 (dependency approval), D4 (confirm fonts), D5, D6a to D6d, the remainder of D7 (named signatories, verification URL), D8 and D13 (participation presets), D9 (ties), D10 (learner privacy), D11 (email), D12 (overlap with the sponsor-imagery branch), D14 (stars and finishes).

Not verified in this revision: the logo file itself, its dimensions or its colours, which are taken from the instruction that came with it.

## 11. Owner decision D6a: the logo's neon palette is official (revision 4)

**Decision**: the official palette is the colours of the supplied logo (magenta, purple, yellow, green and orange on black, with the red QUIZbox wordmark), **not** the red / yellow / green / blue accents of the R01 reference. This supersedes R01's palette wherever the two differ (R01 sections 3, 4 and 7); R01 layouts, award system and print contract are unchanged.

### 11.1 Placeholder token values

Sampled from the supplied image (`3.webp`, 1254 x 1254) by reducing it to 250 x 250 and averaging the pixels of each hue bucket among saturated, bright pixels. These are **estimates from a rasterised, glowing image** (neon glow blends neighbouring hues), not brand values.

**All values below are placeholders: to be confirmed against the official SVG and the owner's verified colour values.**

| Token | Placeholder | Where seen |
|---|---|---|
| `brand.red` | `#E31F1F` | QUIZbox wordmark |
| `brand.yellow` | `#ECDF1B` | Q mark |
| `brand.magenta` | `#F71D73` (pink) and `#E5159F` | Q mark |
| `brand.violet` | `#D528D3` and `#9F2CD2` | Q mark |
| `brand.orange` | `#DEA236` and `#C9702E` | Q mark |
| `brand.green` | `#A3DB2F` (yellow-green, the strongest green bucket), `#49C441` | Q mark |
| `brand.black` | about `#030303` | background |

How these are used (design rules for C-02, to be reviewed by the owner):
- The five-hue neon set replaces R01's four accents for strips, corners, the four-colour **participation** seal, the verification seal and decorative geometry. Participation stays "four-colour neutral, no stars": it uses a **four-hue subset** of the logo hues, and which four is a choice for the owner (D6e).
- Neon colours are saturated and glow on black; on ivory or white stock they print differently and lose contrast (yellow on ivory in particular). Accent text never uses yellow or orange on light backgrounds; accents are used as fills and rules only. Dark architectural borders (R01's midnight or charcoal for Champions Collection) suit the palette; Prestige Classic on ivory will use the neon set sparingly. Grayscale legibility is tested per the reference.
- **Placement metals stay gold, silver / platinum and bronze / copper, and mean podium placement only.** The neon yellow and orange are brand accents and must not be used as, or mistaken for, the gold and bronze award finishes; the award tokens are separate (`award.gold`, `award.silver`, `award.bronze`) and each template is checked at thumbnail size for that confusion. This is in addition to the Q-Badge separation in section 9.

### 11.2 Updated open items

Open, owner input needed:
- **Official logo as SVG** (or transparent PNG of 3000 px or more) and a light-background version; **exact verified colour values** replacing the placeholders above (D6b).
- **Tagline** wording (D6c) and permission to commit the logo to `public/` (D6d).
- **D6e (new)**: which four of the five hues form the participation seal; whether the black background is ever used as a certificate canvas (the logo is designed for black, the reference for ivory or white).
- **Verification domain** (production URL for the QR) and **signatory names and titles**, if anyone is named beside "Quiz Box Solutions" (rest of D7).
- **D1** one engine, **D2** sponsor-competition lock marker, **D3** PDF dependency approval, **D4** confirm fonts, **D5** league certificates.
- **D8 and D13** participation presets, **D9** ties, **D10** learner privacy, **D11** email delivery, **D12** overlap with the sponsor-imagery branch, **D14** stars and metal finishes.

Not verified: the sampled colours are approximations and were not checked against any official value; nothing was viewed in a browser or printed.

## 12. Owner answers D1 to D14 (revision 5)

### 12.1 Decision register

| # | Answer | Consequence |
|---|---|---|
| D1 | **All** certificates for any action on the system are issued by QuizBox through **one** engine. Inter-school certificates must state "Inter-school" as the activity, with a date stamp. | Every certificate shows an **activity type** and a **date**. Slice C-08 (inter-school onto the engine) is **wanted, not optional**. `certificates` gets `activity_type` (for example `INTER_SCHOOL`, `SPONSOR_COMPETITION`) and an issue date stamp; both print on the certificate and are shown on the verify page (activity is not personal data). The existing `quizbox_interschool.certificates` rows stay readable; C-08 decides, with a reviewed backfill, how they are represented, and does not delete them. |
| D2 | Add the results-lock marker; never issue from an unlocked leaderboard. | Additive columns on the sponsor competition draft (`results_locked_at`, `locked_by`, `dispute_closes_at`) with a lock function and test, in C-03/C-05. The issuer refuses when unset. |
| D3 | **Approved**: `pdf-lib` plus `fontkit`. | Dependencies added in C-04 (the first slice that renders PDF). Not added in C-02. |
| D4 | Formal font **Cormorant Garamond**, embedded. Support sans: **Inter** (chosen from R01's Manrope or Inter). | Inter was chosen for its wide language coverage and legible figures at small sizes (serial numbers, dates). Both are open-licence families; the licence files are confirmed and committed next to the font files when they are bundled, not assumed. A glyph test for Ghanaian names (including the letters epsilon, open o and eng) and accents runs before the fonts are accepted; if a face lacks a glyph the fallback is decided then. |
| D5 | Not in this programme. | No league certificates. |
| D6 | Palette = the colours of the supplied logo artwork; four accent colours sampled from it; placeholders until confirmed against the official SVG. | See 12.2. One question remains for the owner. |
| D7 | Owner wrote "Supplied", but **no signatory names, titles, verification domain or SVG have reached this work**. Company: **Quiz Box Solutions**; QuizBox is the product name. QuizBox block: "Quiz Box Solutions", blank space above, typed note "For QuizBox". Sponsor block: the sponsor account's name. No signature of any kind. | Still **missing**: signatory names and titles (if any are to be named), the verification domain, the official SVG. Until the domain is supplied, the QR in samples is the labelled placeholder from R01 and the verification base URL is a setting, not hard-coded. |
| D8 | Participation certificates **off by default**, set explicitly per competition. | `participation_certificate_enabled` defaults false. |
| D9 | Ties use the existing rank; two rank-1 rows both get FIRST PLACE. | The issuer reads `leaderboard.rank` as is. A tie test is added. |
| D10 | Keep the short-name rule for managed (under 13) learners; school printed on the certificate, never on the verify page. | Verify page shows only: name (short name for managed learners), competition title, activity type, certificate type, position, issue date, sponsor name if any, validity. |
| D11 | Email and WhatsApp later; start with in-app notice and download. | No email attachments or share images in the first slices. |
| D12 | **Sponsor logo declaration**: on every sponsor logo upload, a checkbox declares that the sponsor owns the logo or has the right to use it. The declaration is **stored** with the asset: who, when, which asset and its checksum, and the exact wording shown. **Sponsored issuance is blocked without it.** | New table `sponsor_logo_declarations` (immutable rows; the wording shown is stored as text and a wording version), linked to the stored asset checksum; the issuer in sponsored mode requires a declaration for the exact asset checksum being printed. A replaced logo needs a new declaration. Built in C-03 (table) and C-05 (gate); the upload UI comes with the settings UI. |
| D13 | Default preset **"winners only"** (1st, 2nd, 3rd); the other presets stay available per competition. | Preset list: winners only (default); winners + participation for non-placers; all eligible including podium; participation above a completion threshold; suppress participation. The chosen preset is stored and logged as an event. |
| D14 | 3, 2 and 1 stars; gold, silver, bronze. | Confirmed for all four templates. |

### 12.2 Palette: second logo, and the remaining question

The owner supplied a second image (`4.webp`: the Q diamond icon on black, no wordmark). The same sampling method (250 x 250, bright saturated pixels, grouped by hue) gives, as **placeholders to be confirmed against the official SVG**:

| Token | Placeholder |
|---|---|
| `accent.yellow` | `#F7EC10` |
| `accent.magenta` | `#F01AEF` (and pink `#F20AA8`, `#F2156C`) |
| `accent.violet` | `#AE12F3` |
| `accent.green` | `#1DDE18` (and `#0EF660`) |
| `accent.orange` | `#F3A70C` |
| `accent.red` | `#F22324` (icon) and `#E31F1F` (wordmark, from the first image) |

These supersede the first-image placeholders in section 11 where they differ (the second image has a cleaner green). "Four accent colours" for strips, corners and the participation seal are taken as **magenta, violet, yellow and green** (the dominant hues of the Q mark), with orange and red as supporting colours; this selection is a placeholder choice, easily changed in the token file. Gold, silver and bronze remain separate podium-only tokens.

**One question for the owner**: the instruction says "the four-colour accents in the reference" but the supplied logos are neon magenta / violet / yellow / green / orange / red, while R01's reference artwork uses red / yellow / green / blue. Which should the certificates use? Current plan: the **logo colours**, as decided in section 11, unless the owner says R01's four.

### 12.3 Overlap check (D12)

`codex/dynamic-subject-and-sponsor-images` (commit `868f8b4a`, not an open pull request) adds `lib/media/brand-images.ts` and migration `20261050100000_dynamic_brand_images.sql` for dynamic subject and sponsor imagery, and touches `lib/core/config.ts` and the release kit. The certificate work will not edit those files. C-03 will read how sponsor assets are stored there and reuse its table or helpers if it merges first; the logo-declaration table above is new and separate. If that branch merges, the migration timestamps and the release kit (`docs/release/sql-parts/index.json`) must be regenerated in order; the owner applies migrations in timestamp order.

### 12.4 Slice plan after the answers

C-01 audit (this PR) -> C-02 contract, tokens and four templates (no database, no dependency) -> C-03 data model, lock marker, declarations, flags (migration) -> C-04 PDF/PNG/HTML rendering with `pdf-lib` + `fontkit`, fonts bundled, private bucket -> C-05 issuance, rules, jobs, supersede -> C-06 verify page, admin, ZIP, My Certificates -> C-07 tests and report -> C-08 inter-school onto the engine (required).

### 12.5 C-02 plan (next pull request)

Files: `docs/certificates/LAYOUT_CONTRACT.md` (per-element table in mm for each template: id, x, y, width, height, alignment, font, size, weight, line height, colour token, max lines, overflow, visibility rule, layer order), `lib/certificates/tokens.json` (shared tokens: palette placeholders, award metals, stars, type scale, spacing, borders, logo limits, QR size 25 to 30 mm, 3 mm bleed, 12 mm safe area), `lib/certificates/registry.ts` (`QBX-CERT-01..04`, awards, brand modes, wording catalogue of approved variants only), `lib/certificates/layout.ts` (pure functions: name fitting and wrapping for 15, 35, 60 and 80 characters without truncation; conditional visibility and reflow; Mode A without any sponsor box), React/SVG templates under `components/certificates/`, an admin-only fixture gallery for the 32 configurations behind `flags.certificates` (default off), clearly marked SAMPLE fixtures with fictional people and a fictional sponsor, and tests (wording catalogue, no HTML in dynamic values, layout fitting, 32 configurations render, stars count 3/2/1/0, no sponsor markup in Mode A, no signature image elements). No database, no new dependency, no real logo file (a marked placeholder mark behind one swap point). The signatory block follows 10.1.

Will not be verified by C-02 unless actually done: real print, grayscale print, QR scan, PDF output (C-04), and the brand match to the official logo.

### 12.6 What is still missing from the owner

Official logo SVG and exact colour values, tagline wording, verification domain, signatory names and titles (if any), the answer to the palette question in 12.2, and the D6d permission to commit the logo file. Everything else in D1 to D14 is answered.

## 13. D6 / D7 handover received: proposed baseline, conflicts and approvals (revision 6)

Source: `QuizBox_D6_D7_Complete_Handover.zip` (owner-supplied, "Revision 1 | Proposed implementation baseline"). It was extracted into a separate folder outside the repository and treated as untrusted data. Nothing from it has been copied into the repository by this docs PR (see 13.5).

### 13.1 What was inspected

- **SVGs** (`Certificate_Logo`, `Icon`, `Monochrome`, `Gold_Seal`, `Wordmark_Dark`, `Wordmark_Light`): by text search, none contains a script, an event handler, an external link, an embedded image, a style import or a `foreignObject`; the only references are in-file gradient references; the six files hold 4 to 28 plain paths each and no `<text>`. Not rendered or viewed, so their look is unchecked. Their README says they are **flat reconstructions**, with the wordmark lettering outlined from DejaVu Sans as an approximation, **not** the original glossy master. They are therefore somebody's redraw, not the official logo, and are kept **placeholder-until-approved**.
- **Tokens and configuration JSON**: `status: proposed`, `productionIssuanceEnabled: false`. The colour values are described as "representative tokens, not exact pixel samples".
- PNGs: `Icon_1024` 1024 x 1024; wordmarks 1520 x 1840 (light one transparent). The two webp originals (neon Q and master emblem) are raster artwork "supplied unchanged"; they are not needed by the certificate engine.

### 13.2 Proposed baseline (recorded as proposed, not approved)

| Item | Proposed value |
|---|---|
| Issuer / product / platform | Quiz Box Solutions (owner's spelling in D7; the handover writes "QuizBox Solutions") / QuizBox / QuizBox.io |
| Corporate colours | red `#FF0000`, white `#FFFFFF`, carbon black `#050505`, charcoal `#202020`, print red `#E00000` |
| Four neon accents | magenta `#FF00D4`, violet `#8000FF`, yellow `#FFE600`, green `#39FF14`; supporting orange `#FF7900`, pink `#FF0054` |
| Premium | gold `#D4AF37`, luminous gold `#FFB52E`, platinum `#E5E4E2`, ivory `#FFFCF2` |
| Tagline | "Play, Learn & Win" (editorial); the artwork keeps its own wording |
| Primary signatory | Ransford Eddy Mensah, Founder & Chief Executive Officer; **typed text only; pending approval**. Optional second signatory: title "Director, Learning & Assessment", name unassigned. Variants: Head of Institution (schools), Competition Director (competitions) |
| Place, language, zone | Accra, Ghana; English (en-GH); Africa/Accra |
| Verification endpoint | `https://quizbox.io/verify`; **not provisioned or tested** |
| Mailboxes | support@, verify@, partnerships@quizbox.io; **not provisioned** |
| Typography | Inter (body), Cinzel Bold (titles), Playfair Display SemiBold (recipient), IBM Plex Mono (serials), Montserrat Bold (marketing) |
| Page and design | A4 landscape; white or ivory background; near-black text; restrained accents; gold for premium awards; no heavy glow, no black background; QR at least 25 x 25 mm; titles 26 to 32 pt, recipient 28 to 36 pt, body 11 to 14 pt |

These **replace** the colour placeholders sampled from the logo images in sections 11 and 12.2 (those were estimates; these are the owner's proposed tokens). They remain placeholders until approved. The palette question in 12.2 is answered by the handover ("no conflict"): accents are the four neon colours; R01's red/yellow/green/blue is not used.

Live issuance stays **blocked** until the handover's own gates pass. This is enforced in two places in the plan: `flags.certificates` (default off) and a separate `flags.certificates_live_issuance` (default off, to be switched on only by the owner after approval); the issuer refuses unless both are on, and unapproved placeholder assets can only render with a visible SAMPLE or DESIGN CONCEPT mark.

### 13.3 Conflicts and gaps for the owner (not decided silently)

| # | Conflict or gap | Detail and proposal |
|---|---|---|
| H1 | **Fonts**: D4 says Cormorant Garamond is the brand and formal font; the handover says Cinzel Bold titles and Playfair Display SemiBold recipient | Proposal: keep D4 (Cormorant Garamond for titles and recipient; Inter for body, as D4 already chose and the handover also names; IBM Plex Mono for serials, which D4 did not cover). Cinzel and Playfair are not bundled. Owner to confirm. Licences of all fonts are unconfirmed here; each licence file is checked and committed when a font is bundled. |
| H2 | **Black background vs white/ivory**: the logo art is designed on black; the handover forbids a black or heavy-glow certificate | Consistent with R01. Certificates are white or ivory; the transparent light wordmark is used; the dark wordmark and the black-background art are not used on certificates. **Contrast risk**: yellow `#FFE600` and green `#39FF14` are very light on ivory (roughly 1.2 to 1.4 to 1 by the usual contrast measure, estimated, not measured with a tool), so they are used only as fills, rules and seal segments, never as text, and grayscale legibility is tested. |
| H3 | **Signatory vs the no-signature rule**: D7 says QuizBox block "Quiz Box Solutions" with "For QuizBox" above, and no signature of any kind. The handover proposes a named individual and says "use authorised uploaded signature assets only". | Proposal: the block stays as D7 says; a named signatory (Ransford Eddy Mensah, Founder & Chief Executive Officer) may appear as **typed** name and title only if approved; **no signature upload feature is built**. Owner to confirm both the name on certificates and the dropping of signature assets. Spelling "Quiz Box Solutions" (D7) versus "QuizBox Solutions" (handover) to be confirmed. |
| H4 | **Percentage award families** (Participation, Completion, Achievement 70 to under 80, Excellence 80 to under 90, Distinction 90 to 100, Championship): beyond the competition-placement scope agreed so far | See 13.4. |
| H5 | **Podium metals vs "gold for premium awards"** | Gold, silver and bronze are podium-only (R01 section 6, D14). Distinction or Excellence must not borrow them. Owner to say how the non-podium families look (proposal: distinct accent treatments, no metals). The handover gives gold and platinum but **no bronze token**; platinum `#E5E4E2` is too light to show as silver on ivory, so darker silver and a bronze value are needed. |
| H6 | **Identifiers**: public ID of at least 128 bits plus serial `QB-GH-YYYY-NNNNNN`; today's code is `QBC-` plus 12 hex characters (48 bits) | Proposal for the new engine: a random 128-bit public id (URL-safe) carried by the QR and `/verify/[publicId]`; a human-readable serial allocated atomically (counter row per market and year, `GH` from the market's country) printed beside it. Lookups rate-limited. Existing `/verify/[code]` keeps working for old codes. Whether the repo already has a rate-limiting helper for public routes was not audited. |
| H7 | **Statuses**: handover says Draft / Issued / Revoked / Expired; the original brief says pending / rendering / completed / failed / superseded / revoked | Proposal: two fields. `lifecycle`: DRAFT, ISSUED, SUPERSEDED, REVOKED, EXPIRED (default no expiry). `render_status`: PENDING, RENDERING, COMPLETED, FAILED. The verify page reports valid, superseded, revoked or expired. |
| H8 | **Extra tables**: `certificate_signatories`, `certificate_award_rules` | Accepted. Signatories hold typed name, title, variant and version only, with no signature-asset column. Award rules hold placement and (later) threshold rules, versioned; each issued certificate snapshots the template, rule and signatory versions. Organisation-specific numbering and branding beyond sponsor name and logo is deferred. |
| H9 | **Verification endpoint and mailboxes** are unprovisioned | `certificates.verify_base_url` is a setting, not hard-coded. No mailbox address is printed on certificates or on the verify page until the owner confirms it is provisioned. Also needs `GET /api/v1/certificates/verify/[publicId]`; whether the app has other `/api/v1` routes was not audited. |
| H10 | **Tagline wording** now has three forms ("Play. Learn. Win.", "Play Learn & Win", "Play, Learn & Win") | Handover answers D6c as "Play, Learn & Win". Owner to confirm it is the one printed. |
| H11 | **Signatory authority** is unconfirmed, and the handover's own checklist lists ten unticked approvals | See 13.6. |

### 13.4 How the percentage families fit the single engine (D1)

One engine, one `certificates` table, one verify page. Each certificate has an `award_family` and an `activity_type`:

- **Placement awards** (First, Second, Third, Participation in a competition) are what C-02 to C-08 build. The handover's "Championship" is treated as the same thing as the competition podium (First to Third), not a fourth tier.
- **Score-band awards** (Completion, Achievement, Excellence, Distinction) are **not** competition results: they come from an assessment score or completion, are evaluated on **unrounded** scores (>=70 and <80, >=80 and <90, >=90), and need a different source adapter and rule table rows. They are deferred to a later slice after C-08 (proposed **C-09**), designed now only so that the schema does not block them: `award_family` is a registered value, rules live in `certificate_award_rules`, and the adapter interface returns "recipient, family, evidence". Scope and visuals of C-09 need the owner's approval (H5).
- Every non-competition certificate must print and verify as an **internal QuizBox award, not an official NaCCA, GES or WAEC grade or accredited qualification**. The existing 32-configuration matrix does not grow in C-02.

### 13.5 Assets: when and where they enter the repository

Not in this docs PR. In C-02, only under `lib/certificates/assets/` (SVG and token JSON used by the renderer) and, if a served image is needed, `public/brand/`, each file prefixed `PLACEHOLDER-` and listed in a manifest with its source, checksum and approval status "proposed". Candidates for C-02: `Certificate_Logo.svg` (or `Wordmark_Light.svg`; the two files are the same size and were not diffed), `Icon.svg`, `Monochrome.svg`, `Gold_Seal.svg`, and the tokens merged into `lib/certificates/tokens.json` with `status: proposed`. Not copied: the webp originals, the dark wordmark, the PNGs. D6d (permission to commit the logo) is treated as granted for placeholders only, because the owner supplied them for development; the owner is asked to confirm. Per D12, no sponsor logo is involved yet.

### 13.6 What the owner must approve (consolidated)

1. The institutional SVG logo set (flat reconstructions, DejaVu-approximated lettering) as official, or supply the original vector master.
2. The palette tokens in 13.2, plus a darker silver and a bronze value for the podium metals (H5).
3. Typography: confirm D4 (Cormorant Garamond) over the handover's Cinzel and Playfair (H1); font licences.
4. The typed signatory (name, title) and the issuer spelling; confirm no signature images or uploads (H3).
5. `https://quizbox.io/verify` as the production endpoint, after it is deployed and tested; and which mailboxes exist (H9).
6. The tagline wording (H10).
7. The identifier and status design (H6, H7) and the extra tables (H8).
8. Whether score-band awards are in scope, when (proposed C-09), and how they look without podium metals (H4, H5).
9. The competition participation presets and award rules (D13 default "winners only"), and finally the live-issuance switch.

Still not verified: the SVGs were not rendered or viewed; the contrast figures are estimates; no font licence file was checked; no verification URL was tested; nothing was printed.

## 14. Owner decision: handover fonts for certificates (revision 7)

**Decision (H1 answered)**: certificates use the handover typography: **Inter** (body), **Cinzel Bold** (certificate titles), **Playfair Display SemiBold** (recipient names), **IBM Plex Mono** (serials). **Montserrat Bold is for marketing only** and is not used on certificates. This **replaces the D4 answer** (Cormorant Garamond); sections 12.1 (D4 row) and 13.3 (H1) are superseded. Cormorant Garamond is not bundled.

### 14.1 Licence check

Each font's licence file was read from the `google/fonts` repository (`ofl/<family>/OFL.txt`) on this date. This is the distribution the app would bundle from; the upstream project repositories were not separately checked.

| Font | Licence | Reserved Font Name | Copyright line |
|---|---|---|---|
| Inter | SIL Open Font License 1.1 | none declared | 2020 The Inter Project Authors |
| Cinzel | SIL Open Font License 1.1 | none declared | 2020 The Cinzel Project Authors |
| Playfair Display | SIL Open Font License 1.1 | **"Playfair Display"** | 2017 The Playfair Display Project Authors |
| IBM Plex Mono | SIL Open Font License 1.1 | **"Plex"** | 2017 IBM Corp. |
| Montserrat (marketing only) | SIL Open Font License 1.1 | none declared | 2024 The Montserrat.Git Project Authors |

What OFL 1.1 allows that matters here: the fonts may be used, bundled and **embedded in documents** (including PDF) and redistributed with an application, provided the copyright notice and licence text travel with the font files and the fonts are not sold on their own. Embedding a subset in a PDF is ordinary use. This is a reading of the licence text, not legal advice; the owner may want counsel to confirm.

### 14.2 Consequences for the build

1. **Licence files are committed beside the font files** (`OFL.txt` per family) with a manifest listing source, version and checksum.
2. **Reserved Font Names**: Playfair Display and IBM Plex Mono declare one. Modified versions may not use the reserved name. Therefore fonts are taken as **unmodified static files from the upstream releases**, and we do not generate our own instances from variable fonts and ship them under the same name.
3. **Variable fonts**: the `google/fonts` copies of Inter, Cinzel and Playfair Display are variable (weight axis). `pdf-lib` with `fontkit` embeds one font file as one face, so the PDF renderer needs **static Bold / SemiBold / Regular files** for those weights from upstream. IBM Plex Mono ships static files already. If a static upstream file for a needed weight cannot be found, the fallback is raised with the owner rather than faked with synthetic bold.
4. **Glyph test** (C-02 tests, repeated in C-04): the names and diacritics the reference requires, including Ghanaian letters (epsilon, open o, eng), accents, apostrophes and hyphens, must render in the recipient face; where Playfair Display or Cinzel lacks a glyph the case is reported, not hidden. Cinzel is an all-capitals-style display face, so titles are fixed approved strings, never learner text.
5. **Font load in the app**: C-02's browser gallery uses the app's existing self-hosting approach (`next/font`) so no font file is committed in C-02. Font files are bundled in C-04 together with the PDF engine, since that is the first slice that embeds them.

### 14.3 Plan change

C-02 uses Inter, Cinzel Bold, Playfair Display SemiBold and IBM Plex Mono in the layout contract and tokens (`typography.title`, `typography.recipient`, `typography.body`, `typography.serial`). Name-fitting for 15, 35, 60 and 80 characters is tuned for Playfair Display SemiBold, which is a wider face than the one assumed earlier, so long names wrap onto two or three lines at a reduced size rather than shrinking below a legible minimum (proposed 20 pt for the recipient; the handover range is 28 to 36 pt).

Open: font licences confirmed only as far as stated in 14.1; static upstream files for each weight are not yet located; no glyph test has been run; nothing rendered.
