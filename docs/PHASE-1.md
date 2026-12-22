# Phase 1: First release (single defendant)

> **Status: working brief, approved for implementation (owner, 2026-12-21).** It lists every requirement Phase 0 did not deliver and the roadmap does not defer to Phase 2 or 3, then the work plan, checkpoints, acceptance criteria and stop point. Stop at each checkpoint and at the stop point; do not start Phase 2.

**Goal (SPEC, Roadmap):** a first release that attorneys can use for real trial prep on single-defendant cases.

> **Gate 1:** two attorneys use it in real trial prep, and the exports need no reformatting. Phase 1 is also not complete until an attorney has reviewed the .docx layout (R9) and a California attorney has reviewed the disclaimers and licensing (R14) (owner, 2026-12-21).

**Gate 0 is met** (owner, 2026-12-21): every template round-trips and the rendering rules are signed off; further golden reviews are not required first.

Read `CLAUDE.md`, `docs/SPEC.md`, `docs/UI.md`, `docs/design/technical-design.md` and the ADRs in `docs/decisions/` first. Section references below are to `docs/SPEC.md` unless noted.

## How to work

- **Commit to `master`** as work progresses, in small commits; CI (`.github/workflows/ci.yml`) must stay green. Extend CI to lint, typecheck and test the new packages.
- **Tests ship with every change.** Engine changes need engine tests. Never weaken, skip or delete a round-trip or golden test to make CI pass; report it instead.
- **The corpus is not yours to reword.** Template changes in this phase are limited to adding metadata (`related` links and definition tags, R5). Every template must still round-trip; run `node scripts/format.ts <n>` and `node scripts/stamp.ts <n>` (from `packages/engine`) after editing one. Never correct official typos; suspected flaws become errata. Never promote golden candidates.
- **Significant choices get an ADR** (`docs/decisions/0010-…` onward): at least the UI framework and component library, the compiled corpus format, the end-to-end test tooling, and the court-paper layout adopted for .docx.
- **Ambiguity:** add the question to `docs/QUESTIONS.md`, take the most conservative option, keep going. The owner prefers too many questions to a wrong guess.
- **Dependencies:** permissive licenses only (CLAUDE.md); ask before anything else. Note each new runtime dependency's license in the relevant ADR.
- **Data:** fixtures and screenshots use fictional names only. Durable scratch work goes in the gitignored `.review/`.
- **Things only the owner does** (prepare them, then ask; never do them yourself): create or configure the Cloudflare account, Pages project, Worker, domain and tokens; create the GitHub App, install it and hold its private key; add CI secrets; deploy to production; review proposed `related` links; arrange the attorney reviews.

## Engine facts the app relies on

- API (technical design §5.1): `render(t, input, mode)` returns `blocks`, `missingFields`, `unanswered`, `relevant` (every question consulted under the current answers; show exactly these, R6) and `errata` (already excludes `audience: internal`). `suggestAnswers` gives defaults to offer; `expandRepeats` and `copyKey` handle repeatable content (ADR 0008); `toPlainText` produces plain text; `annotated` mode tags runs for highlighting and click-to-question.
- The engine entry (`packages/engine/src/index.ts`) also exports `parseTemplateYaml` and `validateTemplate`, which pull in `yaml` and `ajv`. The app must import only the rendering modules (or a separate entry point you add), so neither ends up in the bundle; add a check that enforces this.
- Bench Notes come from `data/extracted/<release>/<n>.json` (`bench_notes` has `bench_notes`, `authority` and `related_issues`); `corpus/release.json` names the release. The Instructional Duty text (R4) and LESSER INCLUDED OFFENSES entries (R5) are parsed at compile time, not at runtime.
- Case file v1 (technical design §7) has an `override` field for local overrides, which are Phase 2. Keep the field (null) for format stability but build nothing for it.

## Starting point (what Phase 0 delivered)

- All 782 instructions in the 2026-10 corpus are encoded (machine-checked), round-trip against the official text, and pass property tests. Repeatable content (ADR 0008), linked questions, errata and suggestions are in the engine.
- Rendering engine (`packages/engine`): jury, annotated and source modes, validation, suggestions.
- Extraction CLI (`tools/extract`) for the edition and supplements, with Bench Notes.
- Designs only, not built: case file format v1, freshness manifest v1, local override patch v1, relay API v1 (technical design §7–§10).
- Eight attorney-approved goldens (200, 220, 226, 860, 926, 945, 1800, 3470). Rendering rules 1–11 signed off.

## Out of scope (Phase 2 or later)

- Template editor; local overrides (fixing an instruction on this device, technical design §9); proposed fixes sent upstream as pull requests; pending community fixes applied locally; tracking the status of one's own reports (Phase 2). Local overrides moved to Phase 2 by the owner, 2026-12-21.
- Human review of the most-used instructions (Phase 2).
- Multi-count cases with plurals derived from case data; in Phase 1 each `[s]` stays a question (Phase 2).
- Multiple defendants, per-defendant elements, in-app review for maintainers (Phase 3).
- Items marked *(later)* in the SPEC: saved starter sets, .docx re-import and its "export clean copy" option.
- The source watcher and the release updater (owner, 2026-12-21): the daily check of courts.ca.gov, re-extraction and diffs, re-encoding a new release as pull requests with CI previews, merging an edition with its supplement, and the relay's encoding-request endpoint (SPEC, Ingestion pipeline). Not assigned to a later phase yet.
- Decided against: PDF export, a desktop (Tauri) build, self-hosting kits.

## Requirements

### R1. App shell (PWA)

- New package `packages/app`: a static, offline-capable PWA with a TypeScript UI (technical design §1). It imports compiled template JSON, not YAML, so `yaml` and `ajv` stay out of the bundle.
- Service worker keeps the last good app and corpus; the app works offline (Web delivery).
- Storage: IndexedDB or the Cache API for the corpus and working copy, never `localStorage`; request persistent storage; the corpus is a re-downloadable cache.
- Shows app and corpus versions; prompts to reload when a new version is ready.
- If service workers or storage are blocked, it still works online in a tab.
- **Primary target: Microsoft Edge on managed Windows machines** (owner, 2026-12-21), including policies that block file-system access, clear site data on exit or disable service workers. Firefox and Safari must still work.
- Desktop-first, usable on smaller screens; side-by-side questions and preview at 1280px and wider, a toggle below that (UI.md).
- UI principles from UI.md: dense layouts, keyboard navigation (especially tabbing through inputs), an open-source component library with its defaults, very short transitions, no modal dialogs for routine actions, consistent icons, sparing color.

### R2. Case facts (§1)

- No setup step up front. A case fact is asked for the first time a blank needs it, then reused.
- People: name, title, agency, pronouns (he/she/they), and Doe naming for protected witnesses and victims. Entered once and bound per instruction; a blank such as `<insert officer's name>` offers the people already entered.
- Counts: number and charge, linked to `[in Count ______]` blanks.
- A side panel lists the facts entered so far, editable at any time; changes flow to every instruction that uses them.
- The caption (court, case number, parties) and proposing party are asked only at .docx export.

### R3. Case files (§1, §8, Web delivery; technical design §7)

- Save, reopen and duplicate case files as real files (`.calcorral.json`, case file format v1). Browser storage is only a working copy.
- Optional passphrase encryption (WebCrypto, AES-GCM, PBKDF2; envelope in technical design §7). No recovery for a lost passphrase.
- "Unsaved changes" indicator and last-saved time.
- **Nothing may depend on browser-specific APIs** (owner, 2026-12-21). Many users can run only Microsoft Edge on locked-down machines, where IT policy can switch features off. Download and open-file must always work. Saving back to the same file (File System Access API, available in Edge and Chrome but blockable by policy) is an optional convenience used only when it is present and allowed.
- Unknown fields are preserved; versioned migrations run on open (technical design §11).
- When a reopened case's instructions changed in a newer corpus, show which ones and the before/after text (§7).

### R4. Instruction picker (§2)

- Browse by series (100 Pretrial through 3500 Concluding); search by number, title or Penal Code section.
- Each instruction shows its review level (machine-checked or reviewed), its status (current, superseded, flagged) and its source release.
- Shows the Bench Notes' Instructional Duty text while picking. Informational only; never claims a list is complete.
- The set is in numerical CALCRIM order by default, including added suggestions; the user can reorder by hand.

### R5. Suggested instructions (§2; Template format: Links to other instructions)

- **References:** suggest instructions named in the text or Bench Notes (2652 → 2670). The user accepts or dismisses each.
- **Definitions:** when an instruction relies on another for a definition (2110 → 2241 for *driver*, *driving*; the fifteen "[The term *firearm* is defined in another instruction.]"), suggest it and name the terms. Warn before export if such a definition is kept without the instruction that defines it. An added definition instruction appears once, in its numerical position.
- **Already defined earlier in the set (Q11):** at an optional (bracketed) definition already given in an earlier instruction of the set, say so and name that instruction. The user decides; nothing is removed or moved. Required definitions get no reminder.
- **Lesser included offenses (always asked):** whenever an instruction for a charged offense is added, ask which lesser included offenses to instruct on. Show the instruction's LESSER INCLUDED OFFENSES Bench Notes verbatim, reviewed one-click links where they exist, a search for any other instruction, "None" and "Add another". Suggest the matching verdict-form instruction (3517, 3518 or 3519). The prompt never depends on links existing.
- **Corpus work this needs:** only 4 templates have `related` links today (format in technical design §4.7).
  - Write a tool that reads the extracted records and proposes reference, definition and lesser-included links (from the LESSER INCLUDED OFFENSES entries and "give CALCRIM No." style references in text and Bench Notes). Output a review list for the owner, one line per proposed link with its evidence. Only links the owner approves are added to templates.
  - Add a schema field that tags the term an optional definition paragraph defines, for Q11 (schema change with tests and a short ADR). Tag templates from approved proposals only.
  - The lesser-included prompt must work, with search, before any links exist; link work never blocks the rest of Phase 1.

### R6. Questionnaire (§3)

- Start with one screen per instruction; this layout is provisional and may be replaced once it's tried (owner, 2026-12-21), so keep the question model independent of the screen layout. Question types: yes/no for optional text, pick-one for alternatives, pick-one-or-more for lists, text or case-data fields for blanks, a count for repeatable content.
- Each drafter's note shown verbatim beside the questions it governs, with a link to the Bench Notes.
- Only the questions rendering consults under the current answers are shown, so dependent questions appear and disappear.
- Suggestions (a/an, plurals, repeated lists, wording that follows a count) are offered as defaults the user confirms, never applied silently.
- Cross-instruction answers (defendant, officer, count) carry over, with a per-instruction override.
- An instruction can't be marked complete while any question is unanswered.

### R7. Live preview (§4; Errata)

- Rendered text beside the questionnaire, updating as the user answers.
- Toggle to the official template with the user's choices highlighted (annotated mode), so every choice can be checked against the source.
- Errata that reach the document are shown beside the affected text ("CALCRIM prints this as shown; possible misprint: …") and in the highlighted view. Internal errata are never shown.

### R8. Editing and special instructions (§5)

- Hand edits to rendered text are kept as a diff against the generated text; the instruction is marked "modified".
- An edit beyond the template's options flags a possible special instruction under rule 2.1055 and asks for supporting citations, printed at the bottom of its page.
- Fully custom special instructions can be added, with required citations.

### R9. Export (§6)

- **Proposed set (.docx)** per rule 2.1055:
  - Cover page with caption and proposing party.
  - Index of approved instructions by number, special instructions numbered consecutively, and the checklist (given as proposed / given as modified / refused / withdrawn).
  - Each instruction on its own page, number and title at the top.
  - No blanks or unused brackets.
  - Formatted as a court paper under the trial court rules (pleading layout). Read the rules themselves on courts.ca.gov (at least rule 2.1055 and the rules on the form of papers in title 2 of the California Rules of Court) and record the layout you adopt, citing each rule, in an ADR.
- **Jury copy:** the same text without numbers, titles and citations.
- **Plain text / clipboard.**
- Every export's footer names the CALCRIM release and carries the short disclaimer.
- Export is blocked for superseded instructions until the user explicitly overrides (§7).
- Library: `docx` (MIT), in the browser.
- **Layout checks.** The owner has a sample filing (`.doc`) in `.cache/`. It is a real case document: it stays out of source control, automated tests must not depend on it, and no names, case numbers or text from it may appear in fixtures, docs or commits. Compare the generated layout with it manually or in uncommitted local checks only. Committed tests use fictional data. **An attorney must also confirm the .docx layout by hand** before Phase 1 is complete.

### R10. Freshness (§7; Freshness manifest; technical design §8)

- Check the manifest on launch and at least weekly while open. Check every downloaded file against its SHA-256 in the manifest; install a new corpus only when every file checks out, otherwise keep the last good one and say so in the status line. Refuse a manifest older than the installed one (ADR 0009).
- Without the watcher, a newer release reaches the manifest only when the maintainer publishes one, so in practice the offline schedule check below is the main warning. The app still implements the per-instruction status rules, so they work once releases are published.
- Per-instruction status: an instruction whose official-text hash changed in a newer release is superseded (export blocked until overridden). Revoked or renumbered instructions are flagged in saved cases.
- Offline schedule check: warn when the corpus predates the last expected February or October release by more than 30 days.
- An always-visible, quiet status line ("October 2026 release · checked today"; "checked 4 days ago (offline)"), never a popup; it changes emphasis only when a warning applies.
- Download only changed instruction files.

### R11. Flags and review levels (§9)

- **Flag an instruction** from the questionnaire or preview: category (wording, missing option, wrong condition, other) and a note, sent through the relay. No account needed; optional email. Warn users not to include case details; never send rendered text.
- **Flag banners:** instructions with open flags show the report summaries in place.
- **Review level shown** on every instruction.

### R12. Submission relay (Community fixes and publishing; technical design §10)

- New package `packages/relay`: a same-origin HTTP function written against the Fetch API, deployed as a Cloudflare Worker.
- Phase 1 endpoints: `GET /api/v1/challenge` and `POST /api/v1/flags` (contract in technical design §10; its other endpoints are later phases). Flags become issues in this repository (`goakley/cali-corral`; one repository for code and corpus, ADR 0001) through the owner's GitHub App, labeled so template reports can be routed (`corpus/**`, ADR 0001).
- Abuse controls: per-IP rate limits, ALTCHA proof of work, size limits, schema checks, unknown fields rejected. No field can hold rendered text or case data.
- Tests mock GitHub; no test calls GitHub or Cloudflare.

### R13. Build and deployment (Community fixes and publishing; Web delivery; ADR 0009)

- On every merge: validate all templates, compile one JSON file per instruction (content-hashed names) plus Bench Notes, build the manifest with every file's SHA-256 (content-hashed file names), deploy with the app. No signing (ADR 0009). The compile step is a script (Node runs TypeScript directly, technical design §1); its output is a build artifact, never committed.
- Manifest v1 (technical design §8) keeps `pending_fixes_file`; in Phase 1 it points to an empty list (pending fixes are Phase 2). `body_sha256` is the stamped official-text hash; `status` is `current` for every encoded instruction until a newer release is published.
- Deployment config lives in the repo (Wrangler config, a GitHub Actions deploy workflow) and reads every credential from secrets. Until the owner has created the Cloudflare and GitHub App resources, the deploy job is skipped so CI stays green.
- On issue and pull request events: regenerate the open-flags file (feeds the flag banners).
- Strict Content Security Policy (network only to the app's own origin), no third-party scripts or analytics, reproducible builds with published hashes.
- Corpus and manifest on the app's origin. Hosting: Cloudflare Pages plus a Worker for the relay, for now (owner, 2026-12-21); the code stays hosting-agnostic so the owner's Linux VM remains an option. The owner hosts the main build.
- Secrets (GitHub App credentials, Cloudflare tokens) live in environment variables or CI secrets, documented in `.env.example`, never committed.

### R14. Disclaimers and attribution (Required disclaimers; Legal and licensing notes)

- Required disclaimers on first launch (must be acknowledged), on the About screen, and in short form in every export footer: not official; verify the text; case law can get ahead of CALCRIM; no legal advice; "Instruction text from CALCRIM [release], encoded [date]."
- Credit the Judicial Council as the source in the app and every export; never claim copyright in the text or imply official status.
- **A California attorney reviews the disclaimers and licensing** before Phase 1 is complete (owner, 2026-12-21).

### R15. Privacy (§8; CLAUDE.md)

- No account, no telemetry, no case data on any server. The only network calls: same-origin corpus and manifest fetches, and user-initiated relay submissions (template data and a note only).

## Decisions so far (owner, 2026-12-21)

- **Gate 0** is met without further manual golden reviews.
- **Local overrides** move to Phase 2.
- **.docx layout:** checked manually against the owner's sample filing (never committed; no automated test depends on it), and confirmed by an attorney.
- **Maintainer:** the owner, for now. Reviews flags and link proposals.
- **Legal review** of disclaimers and licensing is required before Phase 1 is complete.
- **Integrity:** content hashes, no signing (ADR 0009). Signing may be useful later if the corpus is served apart from the app or a verifier ships outside it, but it is not a priority.
- **UI:** `docs/UI.md` updated; no reference apps or must/nice-to-have list. The picker, case facts panel, export, flag and first-launch screens are designed during Phase 1.
- **Hosting:** Cloudflare (Pages plus a Worker), for now.

- **Watcher and updater:** out of scope for Phase 1.
- **GitHub App:** owned by the owner; it files issues in this repository.

## Work plan

Suggested order; change it if another order is clearly better, and say why.

1. **Compiled corpus and app shell** (R1, R13's compile step): templates and Bench Notes compiled to JSON, the app served locally, offline caching.
2. **Core loop** (R4, R6, R7, R2): picker, questionnaire, live and annotated preview with errata, people and counts entered on demand. **Checkpoint A** follows.
3. **Case files** (R3): save, open, duplicate, encryption, migrations, the unsaved-changes indicator.
4. **Editing and export** (R8, R9): hand edits, special instructions, the .docx proposed set and jury copy, plain text.
5. **Suggestions** (R5): references, definitions, Q11, the lesser-included prompt; the link-proposal tool and its review list.
6. **Freshness** (R10) and **build and deployment config** (R13).
7. **Relay and flags** (R11, R12). **Checkpoint B** follows.
8. **Disclaimers, attribution and privacy** (R14, R15), then the acceptance criteria.

### Checkpoints

- **Checkpoint A (after step 2):** stop and show the owner a locally running app where an instruction can be picked, answered and previewed. The questionnaire layout is provisional (R6), so the owner decides whether to keep it before more is built on it. Summarize what works and any questions, then wait.
- **Checkpoint B (relay and deploy):** when the relay and deploy workflow work locally with mocks, list exactly what the owner must set up: Cloudflare project and Worker, domain, API token, the GitHub App's permissions and installation, CI secrets, `.env.example` entries. Continue with work that doesn't need them while waiting.
- **Link review:** when the link-proposal review list is ready, hand it to the owner and continue with other work.

## Acceptance criteria

- [ ] CI green: lint, typecheck, all engine tests (round-trip, property, golden), and unit tests for the app and relay.
- [ ] End-to-end browser tests with fictional data cover: pick → answer → preview → save → reopen → export (.docx, jury copy, plain text); an encrypted case file round trip; the app working with service workers disabled and without the File System Access API; offline launch after a first visit.
- [ ] A check shows the shipped bundle contains no `yaml` or `ajv`, and that no request leaves the app's origin during the end-to-end run.
- [ ] Every one of the 782 instructions can be picked, fully answered and exported without errors (an automated sweep with generated answers is fine).
- [ ] Preview and export text match the engine's jury output exactly (tested); the eight goldens export with exactly their approved text.
- [ ] Manifest and hash checks are tested: a corrupt file (old corpus kept), an older manifest (refused), the offline schedule warning.
- [ ] The relay passes its tests with GitHub mocked: schema, size limits, unknown fields, proof of work, rate limits.
- [ ] Manual check notes for Microsoft Edge (Windows if possible), Firefox and Safari, recorded in `docs/design/`.
- [ ] The .docx layout has been compared locally with the owner's sample filing (nothing from it committed) and any differences are listed for the owner.
- [ ] Required disclaimers and attribution are in place (R14).
- [ ] `docs/SPEC.md`, the technical design and `.env.example` reflect what was built; the new ADRs are written.

## Stop point

When the acceptance criteria are met, **stop**. In your final message, summarize what works, what doesn't, open questions, what the owner must do to deploy, and what remains for Gate 1. These belong to the owner, not you: production deployment, the attorney's review of the .docx layout, the California attorney's review of the disclaimers and licensing, and the two-attorney trial use. Do not start Phase 2.
