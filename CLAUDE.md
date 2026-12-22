# Cali Corral

A free, open-source, offline-capable web app (PWA) that turns CALCRIM (California criminal jury instructions) templates into finished, court-ready proposed instructions. Users pick instructions, answer prompts for each blank and conditional, and export a .docx.

- Product spec: `docs/SPEC.md`
- UI direction: `docs/UI.md`
- Current phase brief: `docs/PHASE-1.md` (Phase 0, done: `docs/PHASE-0.md`)
- Decisions: `docs/decisions/` (short ADRs, `NNNN-title.md`)
- Open questions for the owner: `docs/QUESTIONS.md`

## Non-negotiables

1. **Fidelity.** Rendered text must match the official CALCRIM wording exactly. The round-trip test (source-mode render == normalized official text) must pass for every template on `master`. Never "improve" CALCRIM wording, and never correct apparent typos or misprints, even spacing (2670's missing space stays). Record suspected flaws as errata instead, which display them without changing the text (attorney review, 2026-11-22).
2. **No generative AI at runtime.** The rendering path is deterministic. AI may draft templates only in maintainer tooling, and every draft is reviewed by a human before it ships.
3. **Case data never leaves the user's device.** No telemetry, analytics or third-party scripts. The only network calls: same-origin corpus/manifest fetches, and user-initiated relay submissions (template data and a note only, never rendered text).
4. **Permissive open-source dependencies only** (MIT, Apache-2.0, BSD, ISC, MPL-2.0, BlueOak-1.0.0). Ask before adding anything GPL/AGPL or proprietary.
5. **Desktop-first UI.** Responsive layouts are welcome but secondary.
6. **CALCRIM only.** No CACI, CALJIC or any other instruction set, ever.
7. **Never imply official status.** Credit the Judicial Council of California as the source. Don't claim copyright in instruction text. Don't describe the app as "official."
8. **Source text comes only from courts.ca.gov PDFs.** Never use LexisNexis, Westlaw, Justia or other republished copies.

## Working agreements

- **Git:** the default branch is `master`. Commit to `master` as work progresses, in small commits, and keep CI (`.github/workflows/ci.yml`) green. New packages get added to CI (lint, typecheck, tests).
- **Work phase by phase.** Each phase brief ends with a stop point. When you reach it, stop, summarize, and wait for review. Do not start the next phase on your own.
- **Ambiguity:** if the spec is unclear or seems wrong, add the question to `docs/QUESTIONS.md`, choose the most conservative option, and keep going. The owner would rather answer too many questions than have something derived wrongly.
- **Significant technical choices** (stack, libraries, formats, contracts) get a short ADR in `docs/decisions/`. Note each new runtime dependency's license there.
- **Tests:** every code change ships with tests. Never weaken, skip or delete a failing round-trip or golden test to make CI pass; report it instead.
- **Templates:** never reword them. After editing one, run `node scripts/format.ts <n>` and `node scripts/stamp.ts <n>` from `packages/engine`; it must still round-trip. Suspected misprints become errata (`audience: internal` when the flaw never reaches jury text, which is then never shown to users). Never promote golden candidates; only an attorney approves goldens.
- **Fixtures and screenshots use fictional names only.** Never commit real case data. `.cache/` may hold real case documents the owner supplied (such as a sample filing for checking .docx layout): use them only for manual or uncommitted local checks, never in automated tests, and never copy names, case numbers or text from them into the repo, commit messages or docs.
- **Scratch work** that should survive a session goes in the gitignored `.review/`.
- **Secrets** live in environment variables, documented in `.env.example`. Never commit them.
- **Owner-only actions:** prepare them, then ask; never do them yourself. Creating or configuring hosting accounts, domains, GitHub Apps and tokens; adding CI secrets; deploying to production; approving proposed links between instructions; arranging attorney reviews.
- **Be polite to courts.ca.gov:** cache downloads locally, use conditional requests (ETag / If-Modified-Since), send an identifying User-Agent with a contact address, and never fetch in parallel. The contact address comes from the `CALI_CORRAL_CONTACT` environment variable (the owner sets it locally; it is never committed). Tooling refuses to fetch if it is unset.

## Repo map

- `corpus/templates/<n>.yaml` — authored templates (schema v1); `corpus/release.json` names the extracted release they're checked against
- `data/extracted/<release>/` — committed extraction output: `<n>.json` per instruction, `index.json`, `sources.json` (PDF URLs + SHA-256), `report.json`, `markup-scan.json`
- `packages/engine/` — rendering engine (TypeScript): `src/` engine, `schema/template.schema.json` (normative), `scripts/` maintainer tools, `test/` unit, round-trip, property and golden tests
- `tests/golden/` — attorney-approved goldens; `candidates/` generated for review (never promote them yourself)
- `tools/extract/` — Python extraction CLI (`calcrim-extract`); `sources.json` lists the official PDFs
- `docs/design/` — technical design, Phase 0 findings, auto-draft report; `docs/decisions/` — ADRs
- `.cache/` (gitignored) — downloaded PDFs and layout cache

## Commands

- Install: `pnpm install` and `cd tools/extract && uv sync`
- All JS checks: `pnpm lint`, `pnpm typecheck`, `pnpm test` (schema, round-trip, property, golden, unit)
- Python checks: `cd tools/extract && uv run ruff check . && uv run ruff format --check . && uv run pytest`
- Download official PDFs (polite, cached; needs `CALI_CORRAL_CONTACT` in `.env`): `cd tools/extract && uv run calcrim-extract download`
- Extract from the cache (no network): `uv run calcrim-extract extract`; markup statistics: `uv run calcrim-extract scan`
- After writing a template that round-trips, stamp its body hash: `pnpm --filter @cali-corral/engine stamp <n>`
- Regenerate golden candidates: `pnpm --filter @cali-corral/engine candidates`
- Corpus-wide auto-draft measurement: `pnpm --filter @cali-corral/engine autodraft [--report FILE] [--out DIR]`

## Licensing

- Code: MIT
- Instruction text: the Judicial Council of California's work, freely available for use and reproduction under Cal. Rules of Court, rule 2.1050(c). Attributed, not claimed.
- Project-authored template structure and annotations: CC0
