# Phase 1: First release (single defendant)

> **Status: requirements draft (2026-12-21).** This lists every known requirement that Phase 0 did not deliver and the roadmap does not defer to Phase 2 or 3. It is not yet a working brief: deliverables, acceptance criteria and a stop point come next, once the open decisions below are settled. Do not start Phase 1 work from this draft.

**Goal (SPEC, Roadmap):** a first release that attorneys can use for real trial prep on single-defendant cases.

> **Gate 1:** two attorneys use it in real trial prep, and the exports need no reformatting.

Read `CLAUDE.md`, `docs/SPEC.md`, `docs/UI.md` and `docs/design/technical-design.md` first. Section references below are to `docs/SPEC.md` unless noted.

## Starting point (what Phase 0 delivered)

- All 782 instructions in the 2026-10 corpus are encoded (machine-checked), round-trip against the official text, and pass property tests. Repeatable content (ADR 0008), linked questions, errata and suggestions are in the engine.
- Rendering engine (`packages/engine`): jury, annotated and source modes, validation, suggestions.
- Extraction CLI (`tools/extract`) for the edition and supplements, with Bench Notes.
- Designs only, not built: case file format v1, freshness manifest v1, local override patch v1, relay API v1 (technical design §7–§10).
- Eight attorney-approved goldens (200, 220, 226, 860, 926, 945, 1800, 3470). Rendering rules 1–11 signed off.

## Out of scope (Phase 2 or later)

- Template editor; proposed fixes sent upstream as pull requests; pending community fixes applied locally; tracking the status of one's own reports (Phase 2).
- Human review of the most-used instructions (Phase 2).
- Multi-count cases with plurals derived from case data; in Phase 1 each `[s]` stays a question (Phase 2).
- Multiple defendants, per-defendant elements, in-app review for maintainers (Phase 3).
- Items marked *(later)* in the SPEC: saved starter sets, .docx re-import and its "export clean copy" option.
- Decided against: PDF export, a desktop (Tauri) build, self-hosting kits.

## Requirements

### R1. App shell (PWA)

- New package `packages/app`: a static, offline-capable PWA with a TypeScript UI (technical design §1). It imports compiled template JSON, not YAML, so `yaml` and `ajv` stay out of the bundle.
- Service worker keeps the last good app and corpus; the app works offline (Web delivery).
- Storage: IndexedDB or the Cache API for the corpus and working copy, never `localStorage`; request persistent storage; the corpus is a re-downloadable cache.
- Shows app and corpus versions; prompts to reload when a new version is ready.
- If service workers or storage are blocked, it still works online in a tab.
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
- Save back to the same file where the File System Access API exists (Chromium); download and open-file elsewhere.
- Unknown fields are preserved; versioned migrations run on open (technical design §11).
- When a reopened case's instructions changed in a newer corpus, show which ones and the before/after text (§7).

### R4. Instruction picker (§2)

- Browse by series (100 Pretrial through 3500 Concluding); search by number, title or Penal Code section.
- Each instruction shows its review level (machine-checked or reviewed), its status (current, superseded, flagged, locally modified) and its source release.
- Shows the Bench Notes' Instructional Duty text while picking. Informational only; never claims a list is complete.
- The set is in numerical CALCRIM order by default, including added suggestions; the user can reorder by hand.

### R5. Suggested instructions (§2; Template format: Links to other instructions)

- **References:** suggest instructions named in the text or Bench Notes (2652 → 2670). The user accepts or dismisses each.
- **Definitions:** when an instruction relies on another for a definition (2110 → 2241 for *driver*, *driving*; the fifteen "[The term *firearm* is defined in another instruction.]"), suggest it and name the terms. Warn before export if such a definition is kept without the instruction that defines it. An added definition instruction appears once, in its numerical position.
- **Already defined earlier in the set (Q11):** at an optional (bracketed) definition already given in an earlier instruction of the set, say so and name that instruction. The user decides; nothing is removed or moved. Required definitions get no reminder.
- **Lesser included offenses (always asked):** whenever an instruction for a charged offense is added, ask which lesser included offenses to instruct on. Show the instruction's LESSER INCLUDED OFFENSES Bench Notes verbatim, reviewed one-click links where they exist, a search for any other instruction, "None" and "Add another". Suggest the matching verdict-form instruction (3517, 3518 or 3519). The prompt never depends on links existing.
- **Corpus work this needs:** only 4 templates have `related` links today. The extractor must propose reference, definition and lesser-included links (it parses LESSER INCLUDED OFFENSES entries and "give CALCRIM No." references), a maintainer reviews each, and templates tag the term each optional definition paragraph defines (for Q11).

### R6. Questionnaire (§3)

- One screen per instruction: yes/no for optional text, pick-one for alternatives, pick-one-or-more for lists, text or case-data fields for blanks, a count for repeatable content.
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
  - Formatted as a court paper under the trial court rules (pleading layout).
- **Jury copy:** the same text without numbers, titles and citations.
- **Plain text / clipboard.**
- Every export's footer names the CALCRIM release and carries the short disclaimer.
- Export is blocked for superseded instructions until the user explicitly overrides (§7).
- Library: `docx` (MIT), in the browser.

### R10. Freshness (§7; Freshness manifest; technical design §8)

- Check the signed manifest on launch and at least weekly while open; verify its Ed25519 signature against the app's trusted keys.
- Per-instruction status: an instruction whose official-text hash changed in a newer release is superseded (export blocked until overridden). Revoked or renumbered instructions are flagged in saved cases.
- Offline schedule check: warn when the corpus predates the last expected February or October release by more than 30 days.
- An always-visible, quiet status line ("October 2026 release · checked today"; "checked 4 days ago (offline)"), never a popup; it changes emphasis only when a warning applies.
- Download only changed instruction files.

### R11. Flags, local overrides and review levels (§9)

- **Flag an instruction** from the questionnaire or preview: category (wording, missing option, wrong condition, other) and a note, sent through the relay. No account needed; optional email. Warn users not to include case details; never send rendered text.
- **Flag banners:** instructions with open flags show the report summaries in place.
- **Local overrides:** fix an instruction on this device right away; it shows as "locally modified". When the upstream template changes, offer keep mine, switch to upstream, or compare.
- **Review level shown** on every instruction.

### R12. Submission relay (Community fixes and publishing; technical design §10)

- New package `packages/relay`: a same-origin HTTP function written against the Fetch API (reference deployment: a Cloudflare Worker).
- Phase 1 endpoints: `GET /api/v1/challenge`, `POST /api/v1/flags`, and probably `POST /api/v1/encoding-requests`. Flags become GitHub issues through a project-owned GitHub App.
- Abuse controls: per-IP rate limits, ALTCHA proof of work, size limits, schema checks, unknown fields rejected. No field can hold rendered text or case data.

### R13. Build, signing and deployment (Community fixes and publishing; Web delivery)

- On every merge: validate all templates, compile one JSON file per instruction (content-hashed names) plus Bench Notes, build and sign the manifest, deploy with the app to the static host.
- On issue and pull request events: regenerate the open-flags file (feeds the flag banners).
- Strict Content Security Policy (network only to the app's own origin), no third-party scripts or analytics, reproducible builds with published hashes.
- Corpus and manifest on the app's origin. Reference hosting: Cloudflare Pages plus a Worker; alternative: the owner's Linux VM. The owner hosts the main build.

### R14. Disclaimers and attribution (Required disclaimers; Legal and licensing notes)

- Required disclaimers on first launch (must be acknowledged), on the About screen, and in short form in every export footer: not official; verify the text; case law can get ahead of CALCRIM; no legal advice; "Instruction text from CALCRIM [release], encoded [date]."
- Credit the Judicial Council as the source in the app and every export; never claim copyright in the text or imply official status.

### R15. Privacy (§8; CLAUDE.md)

- No account, no telemetry, no case data on any server. The only network calls: same-origin corpus and manifest fetches, and user-initiated relay submissions (template data and a note only).

## Not assigned to any phase (decide before the brief)

These are in the SPEC but the roadmap names no phase for them. The first three look needed for Phase 1's freshness promises.

1. **Source watcher** (Ingestion pipeline, steps 1–4): the daily conditional check of courts.ca.gov that detects a new edition or supplement, re-extracts, diffs, and publishes a quick data release marking changed instructions superseded. Without it, freshness warnings rely only on the schedule.
2. **Re-encoding workflow for a new release:** drafting updated templates as pull requests (skeleton plus semantic pass), with CI posting the rendered template, source text and diff on the PR (Ingestion pipeline, steps 5–6).
3. **Corpus merge across releases:** a release's corpus is the edition merged with its supplement instruction by instruction; the manifest needs `superseded`, `revoked` and `reserved` statuses filled from real data.
4. **Encoding requests** (relay endpoint): all 782 are encoded, so this matters only for new or reserved numbers.

## Open decisions

1. **Gate 0:** does the current state meet it? Every template round-trips, the rendering rules are signed off, and eight goldens are approved; should more golden candidates get attorney approval before Phase 1 starts?
2. **Local overrides without a template editor:** the template editor is Phase 2, and the SPEC says local fixes start as "edit the rendered text". Is a Phase 1 local override just a reusable edit of the rendered text, or a template patch (technical design §9) written some other way?
3. **Court paper template:** confirm the .docx layout with practitioners in a few counties (SPEC open question 8). Who provides sample filings?
4. **Maintainers:** who reviews flags and link proposals (SPEC open question 6)?
5. **Legal review before release:** the SPEC asks for a short review by a California attorney of the disclaimers and licensing before release (Gotchas 16; Legal and licensing notes). Part of Gate 1, or a separate pre-release step?
6. **Signing:** Ed25519/minisign is proposed; the final choice was left to Phase 1 (technical design §8).
7. **UI.md TODOs (owner):** reference apps, must-haves vs. nice-to-haves for the main workspace, what may be simplified in Phase 1, and the unfinished screens (picker, case facts panel, export, flag/fix, first launch).
8. **Hosting and the relay's GitHub App:** Cloudflare (reference) or the owner's VM; who owns the GitHub App and its credentials (environment variables documented in `.env.example`).
