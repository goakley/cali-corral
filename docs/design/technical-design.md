# Cali Corral — Technical Design (Phase 0)

Status: draft for owner review, 2026-11-20. Covers Phase 0 deliverable 1. Decisions with lasting effect have ADRs in `docs/decisions/`.

Contents:

1. Stack and repo layout
2. Source text: fetching, extraction, record format
3. Normalization rules (canonical source text)
4. Template format v1
5. Rendering engine
6. Verification
7. Case file format v1
8. Freshness manifest v1
9. Local override patch format v1
10. Submission relay API v1 (contract only)
11. Versioning and migration
12. Interpretations of CALCRIM markup that need attorney review

---

## 1. Stack and repo layout

One monorepo for code, templates, extracted text and tooling (ADR 0001), default branch `master`.

| Part | Technology | Why |
| --- | --- | --- |
| Rendering engine | TypeScript (strict), no UI or Node dependencies in `src/` except `yaml` and `ajv` for loading/validation | Same code runs in CI and the browser |
| Tests | Vitest, fast-check | Property tests need a generator library |
| Templates | YAML in `corpus/templates/<number>.yaml`, JSON Schema 2020-12 validated with ajv | Readable diffs for reviewers; schema is normative (ADR 0003) |
| Extraction (maintainer only) | Python 3.12, pdfplumber/pdfminer.six (MIT), uv, pytest, ruff | Best-in-class PDF layout access with permissive licenses (ADR 0006) |
| CI | GitHub Actions: lint, typecheck, schema, round-trip, property, golden; Python lint and unit tests | |

Node 26 runs TypeScript directly (type stripping), so maintainer scripts need no build step.

```
.
├── CLAUDE.md
├── corpus/
│   ├── release.json            # which extracted release templates are checked against
│   └── templates/<n>.yaml      # authored templates (CC0 structure; JCC text)
├── data/extracted/<release>/   # committed: one JSON record per instruction, plus
│   ├── <n>.json                #   index.json, sources.json, report.json, markup-scan.json
├── docs/                       # spec, phase briefs, ADRs, design, questions
├── packages/engine/
│   ├── schema/template.schema.json
│   ├── src/                    # engine (types, condition, source, render, validate, ...)
│   ├── scripts/                # stamp, candidates, autodraft (maintainer tools)
│   └── test/                   # unit, round-trip, property, golden tests
├── tests/golden/               # attorney-approved goldens; candidates/ for review
└── tools/extract/              # Python extraction CLI (calcrim-extract)
```

Phase 1 adds `packages/app` (PWA) and `packages/relay`. The app will import compiled template JSON, not YAML, so `yaml` and `ajv` stay out of the shipped bundle (engine core is well under 100 KB minified without them).

## 2. Source text

### 2.1 Fetching (`calcrim-extract download`)

- Sources are listed in `tools/extract/sources.json`: the most recent full edition plus every later supplement (currently the 2026 edition, adopted February 2026, and the October 2026 supplement).
- Each request is sequential with at least 3 s between requests, conditional (ETag / If-Modified-Since against `.cache/sources/*.meta.json`) and identified: `CaliCorral-extract/<version> (open-source CALCRIM drafting tool; contact: $CALI_CORRAL_CONTACT)`. The tool refuses to fetch if `CALI_CORRAL_CONTACT` is unset.
- PDFs stay in `.cache/` (gitignored, ADR 0002); `data/extracted/<release>/sources.json` records URL and SHA-256 of each.
- `calcrim-extract extract` works only from the cache (no network); `all` refreshes first.

### 2.2 Extraction pipeline

1. **Layout** (`layout.py`). pdfplumber characters are grouped into baseline rows and re-assembled into *spans* carrying style (bold, italic, size, font). Two things plain text extraction gets wrong are handled here:
   - *Invisible text.* Both official PDFs carry invisible text layers (text render mode 3): an OCR layer in the edition and a tagged accessibility layer in the supplement that duplicates every glyph. pdfminer doesn't expose the render mode, so the tool patches `PDFLayoutAnalyzer.render_string` to drop mode-3 text. A drawn rule with letters over it is an underline, not a blank (1300's underlined "that" had read "t______hat"; extractor 0.3.0). Text filled in white is dropped too: the edition prints white list labels ("5." before "AND", "2." before a note) in 37 instructions, sometimes as a white duplicate of a visible label (extractor 0.2.0, found during drafting).
   - *Drawn blanks.* Fill-in blanks are horizontal rules at the baseline, not characters. Rules on a text row (and shorter than a full-width separator) become explicit blank spans.
   The result is cached per PDF hash as JSON Lines (`.cache/layout/`), since parsing 2,700 pages takes ~5 minutes.
2. **Segmentation** (`segment.py`). Typography identifies structure: titles are Helvetica-Bold ~12 pt `<number>. <title>`; section headings are Helvetica-Bold uppercase (BENCH NOTES, AUTHORITY, LESSER INCLUDED OFFENSES, RELATED ISSUES, COMMENTARY, SECONDARY SOURCES); running headers sit above y = 50 and page numbers below y = 645; the revision line is italic 11 pt starting "New/Revised/…". **SECONDARY SOURCES is publisher material and is discarded** (non-negotiable 8).
3. **Paragraphs.** Within a page, a vertical gap above 14.5 pt starts a paragraph (line pitch is 13–13.5 pt; paragraph gaps are ≥ 15 pt, measured across the corpus). Across a page break, the paragraph continues unless the previous line was deliberately short (the next line's first word would have fit), the new line is dedented, or a new element/note/bracket begins after terminal punctuation.
4. **Normalization** (§3) produces one canonical string per paragraph.
5. **Reconciliation.** Tables of contents are parsed (edition: per-series and per-volume TOCs; supplement: its contents list with "(new)/(revised)") and compared with extracted titles. Reserved numbers are recorded separately.
6. **Merge.** Files are applied in order; a later file supersedes an earlier one instruction by instruction (`supersedes` and `supplement_status` record what happened).

### 2.3 Extracted record format v1 (`data/extracted/<release>/<n>.json`)

```json
{
  "record_version": 1,
  "extractor_version": "0.1.0",
  "number": "945",
  "title": "Battery Against Peace Officer (Pen. Code, §§ 242, 243(b), (c)(2))",
  "source": { "file": "calcrim-2026", "url": "…", "sha256": "…", "release": "…", "pages": [752, 755] },
  "revision_line": "New January 2006; Revised August 2006, …, February 2025",
  "revision_legend": null,
  "body": ["The defendant is charged [in Count ______] with …", "…"],
  "body_indents": [0.0, 0.0, 19.0],
  "bench_notes": {
    "bench_notes": [{ "heading": true, "text": "Instructional Duty" }, { "text": "The court has a *sua sponte* duty …" }],
    "authority": [], "lesser_included_offenses": [], "related_issues": [], "commentary": []
  },
  "excluded": { "secondary_sources_lines": 8 },
  "warnings": [],
  "supplement_status": "revised",
  "supersedes": { "file": "calcrim-2026", "revision_line": "…" }
}
```

`body` is the round-trip target. Bench Notes keep paragraph structure and headings but are not round-tripped (they are displayed, not rendered into instructions).

## 3. Normalization rules (canonical source text)

Implemented in `tools/extract/src/calcrim_extract/normalize.py`; the spacing rules are mirrored by `packages/engine/src/text.ts` (`canonicalSource`) and applied to source-mode output, so template authors don't need to reproduce layout accidents. ADR 0004 records the format.

Canonical text conventions, one string per paragraph:

| Notation | Meaning |
| --- | --- |
| `______` | a drawn fill-in blank (exactly six underscores) |
| `<…>` | drafter note or insert hint (italic officially; no other marking) |
| `*…*` | emphasis: italic text outside notes (defined terms such as *willfully*) |
| everything else | literal, including `[ ] ( ) /` |

Rules, in order:

1. **Glyphs.** Ligatures ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ are expanded. The edition's italic "fi" ligature extracts as `f` + dotless ı (U+0131); `fı` → `fi`. No-break space → space; soft hyphen removed. Unicode NFC. Curly quotes, apostrophes, dashes and § are kept exactly as published.
2. **Line joins.** Lines of a paragraph join with one space, except after `/`, `—` or `–` (no space). A line-end hyphen is kept and joined without a space: instruction text is typeset without hyphenation (every line-end hyphen in the corpus is a real compound such as "self-defense"). In Bench Notes only, a line-end hyphen is dropped when the joined word appears unhyphenated elsewhere in the corpus and never hyphenated (one case in the whole corpus: "Institu-tion").
3. **Spacing.** Whitespace runs collapse to one space. A space just after `[` or `(` is a glyph-gap artifact (`[ or]`): if the character before the bracket isn't a space, slash or another opener, the space moves before the bracket (`charged[ in` → `charged [in`); otherwise it is dropped. Spaces after `/` are not significant (officially both `a/ [or] b` and `a/[or] b` occur, sometimes only because of a line break) and are removed. Blank runs become exactly `______`; exactly one space separates a blank from its `<hint>`; a space between a blank and following `. , ; : ) ]` is a layout gap and is removed. A space before a closing bracket is kept (`[As used here, ](M/m)atter` needs it).
4. **Emphasis.** Italic runs become `*…*` only outside notes. A run that reaches a `<` closes before it and reopens after the `>` if it continues; emitted markers are always balanced. Emphasis never spans markup characters `[ ] ( ) /` (it is split around them), whitespace is moved outside, and emphasis covering only punctuation is dropped. The corpus contains no literal asterisks in instruction text (checked), so `*` is unambiguous there. Revision lines are not emphasized (they are wholly italic and the supplement uses a literal `*`).
5. **Character audit.** Characters outside the expected repertoire are reported per instruction (none in the 2026-10 corpus).

## 4. Template format v1

Normative definition: `packages/engine/schema/template.schema.json` (JSON Schema 2020-12). TypeScript mirror: `packages/engine/src/types.ts`. Semantic rules the schema can't express are enforced by `validateTemplate` (§6.1). YAML is only a friendlier spelling of the JSON (no tags or anchors).

### 4.1 Top level

```yaml
schema: 1
id: "945"
title: "Battery Against Peace Officer (Pen. Code, §§ 242, 243(b), (c)(2))"
source:
  file: calcrim-2026          # extracted record's source file key
  release: "2026-10"
  revision_line: "New January 2006; Revised …"
  body_sha256: "…"            # SHA-256 of the normalized body joined by "\n"
review: machine-checked       # or: reviewed
people:                       # roles besides the always-present "defendant"
  officer: { label: "Peace officer", uses: [name, title, agency] }
related:                      # suggestions shown in the picker
  - { id: "2670", reason: "…" }
questions: [...]
body: [...]                   # blocks
```

The maintainer helper `pnpm --filter @cali-corral/engine stamp <n>` fills `body_sha256` only if the template already round-trips.

### 4.2 Questions

```yaml
- { id: felony, type: boolean, prompt: "…" }
- id: officer_article
  type: choice                       # exactly one
  articleFor: officer.title          # optional: suggest a/an from this field
  options: [{ id: a, label: "a" }, { id: an, label: "an" }]
- id: defense_kind
  type: multi                        # one or more
  options: [{ id: self, label: "self-defense" }, { id: other, label: "defense of someone else" }]
```

A `count` question (with `min` and optional `max`) asks how many copies of repeatable content to give, and a question marked `each: <count>` is asked once per copy (§4.8). An `(a/an)` choice may name `articleFor`: the field whose value follows it, or a choice or multi question whose chosen words follow it (863: "(a/an) (operator/driver/…)"; a multi uses its first chosen item in printed order; no suggestion when that label starts with markup or a blank; a `link`ed choice follows the earlier question it links to when that answer maps). An item printed after "[or other]" is labelled as it prints alone ("document", not "other document"), so the suggestion matches. A question may name `suggestFrom: <question>`, a question of the same type and options whose answer is suggested for it (1808 asks its repeated artifice list twice, at the attorney's request; the UI pre-fills the second from the first for the user to confirm).

Question ids are the stable contract with saved case files (§11). Every question must be used; every reference must resolve. Whether a question is *relevant* is computed, not declared: a question is relevant when rendering consults it under the current answers (`render(...).relevant`), so dependent questions appear and disappear automatically.

### 4.3 Conditions

A small expression language used by `if`, `when` and `onlyIf`:

| Form | True when |
| --- | --- |
| `q` | boolean question `q` is answered yes |
| `q=opt` | choice question `q` is answered `opt` |
| `q~opt` | multi question `q` includes `opt` |
| `q>n` | multi question `q` has more than `n` options selected |
| `!a`, `a & b`, `a \| b`, `( )` | negation, conjunction, disjunction, grouping |
| `@multiple_defendants` | built-in flag; always false in v1 (single defendant) |
| `@repeat` | built-in flag; always false: a printed "<Repeat for each …>" placeholder such as 1851's element 3 (the copies come from a `repeat` node, §4.8) |
| `@copy` | built-in flag; always true: the bracket around a printed copy of repeatable content (3517) |

Unanswered questions make atoms false and are reported as unanswered.

### 4.4 Inline nodes

| Node | Source form | Jury form |
| --- | --- | --- |
| `"text"` | literal | literal |
| `{em: …}` | `*…*` | emphasized run |
| `{field: officer.name, hint: "…"}` | `______ <hint>` (or `______`; `noBlank` → `<hint>`; `printedHint` → `______` + the hint as printed without angle brackets, e.g. `, *list counts …*` in 1808) | the value; missing → `______` and reported |
| `{opt: …, if: cond}` | `[…]` | content if `cond` |
| `{choice: q, options: […]}` | `(a/b/c)`; `bare: true` → `a/b` | option matching the answer (by position) |
| `{when: [c1, c2…], options: […]}` | `(a/b)`; one option only with `when`, `([or] threat of unlawful injury to)` (3184) | first option whose condition holds; none → nothing |
| `{any: q, options: […]}` | `(a/[or] b)`; `slashMissing: {before, erratum}` leaves out a printed `/` (1808's `exchange[,] [or] return`) | selected options with series punctuation (§5.4); `optional: true` → nothing selected renders nothing (3184) |
| `{sep: "or"}` (inside `any`) | `[or]`; `printed: "or"` when it shares its option's bracket, `[or any other article, …]` (1142) | placed by the series rule; `{sep: "(,/;)", punct: q}` takes this gap's separator from choice question `q`, whenever another item follows (1142, attorney 2026-12-01); `{sep: "(and/or)", punct: q}` (printed `[(and/or)]`) takes the list's conjunction from choice question `q` (options "and", "or"), asked only when two or more items are chosen (1551, 1801); `{sep: "or other"}` is `[or other]`, the list's last connector, which drops with the items before it ("tax return, statement, or other document" / "document", 2811); a connector of several words, `{sep: "or the"}`, is `[or the]` ("The (great bodily injury …/[or the] burning …)", 1551); `italic: true` prints the connector in italics, `[*or*]`, inside a defined phrase (821, 2502) |
| `{pronoun: role, forms: [he, she(, they)]}` | `(he/she)`; `bare` → `he/she` | the person's pronoun (§5.3) |
| `{agree: role, sg, pl, alt?, onlyIf?}` | `sg`, or `(sg/pl)` with `alt` | `pl` when the person uses they/them (and `onlyIf` holds) |
| `{note: "…", governs?: [q]}` | `<…>` | nothing |
| `{erratum: e1, printed?: "]"}` | nothing, or the stray markup in `printed` | nothing; the block reports `errata: [e1]` (§4.7) |

Field bindings: `count`, `text.<id>` (free text), `<role>.name|title|agency`.

### 4.5 Blocks

| Block | Source form | Notes |
| --- | --- | --- |
| `"text"` / `[inline…]` / `{p: …}` | one paragraph | |
| `{bullet: …}` | `• …` | dropped in jury mode when its content is empty (official bullets sit outside the brackets) |
| `{note: "…", governs?: […], printed?}` | `<…>` paragraph; `printed` → that text verbatim (1808's italic alternative headings, `*Alternative A—…*`) | shown beside the governed questions |
| `{opt: [blocks], if}` | `[` before the first paragraph, `]` after the last | brackets spanning paragraphs |
| `{elements: [...], conj?, style?, plain?}` | numbered paragraphs | §4.6 |

### 4.6 Element lists

```yaml
- elements:
    - { n: "1", text: [...], end: ";" }
    - { n: "3", and: "[AND]", text: [...], end: "(;/.)" }
    - { note: "Give element 4 when …", governs: [felony] }
    - { n: "4", if: felony, and: "AND", text: [...], end: "(;/.)" }   # source: "[AND" / "4. …(;/.)]"
    - alt: theory              # labeled alternatives for one element position
      or: "[OR]"
      options:
        - { note: "Alternative 1A—force with weapon", elements: [{ n: "1A", … }] }
        - { note: "Alternative 1B—force without weapon", elements: [{ n: "1Bi", … }, { n: "1Bii", … }] }
```

- `n` is the printed label (`1`, `1A`, `(4/5)`, `a`); jury numbering is computed.
- `end` is the printed end punctuation (`;`, `.`, `(;/.)`, `:` or none); `and` the printed conjunction paragraph (`AND`, `[AND]`, `OR`, `[OR]`). For an optional element the conjunction prints inside its brackets (`[AND` … `3. …]`), or with `andOutside: true` as its own line before them (`[AND]` then `[3. …]`).
- Where the number sits (rendering rule 11; the number is always shown): `label: outside` for "1. [text]", `label: bracketed` for "[1.] text" or "[1.] [text]", `label: with-and` for "[AND" / "2.] text" (the conjunction then behaves as bracketed). `strayOpen: <erratum>` prints a stray "[" before the number. `note` prints a drafter note between the conjunction line and the element. `end` may also be `(./;)`; `and` may also be `BUT`.
- Groups: `sequential: true` numbers alternatives given together one after another, keeping their printed letters (540B: 5A/5B, then 6A/6B). In a lettered list the printed letters are kept as printed (2044: "B(1)", "B(2)"). Elements after the first in an alternative may print a conjunction ("5A. …; AND 5B. …"), always shown. Alternatives of one position given together share its number; an alternative that is a whole numbered set ("1. …" / "2. …" / "AND 3. …", 1820) counts up from the group's start, and each set given ends with its printed period.
- `prefix: "B"` numbers a nested list B1., B2., … (507).
- `span: start | middle | end` puts one printed bracket around several consecutive optional elements with the same condition ("[3. …" / "4. …" / "5. …]", 640–642); numbering continues from the list.
- `continuation: {alt, options: [{note?, text}]}` holds alternatives that finish an element's sentence, each printed as its own bracketed paragraph after a note (1000: "3. The defendant accomplished the intercourse by" / "<Alternative 3A—…>" / "[force, violence, …]"). Jury text joins the chosen one onto the element.
- An `alts` block (and an element's `paras`) holds alternatives printed as separate bracketed paragraphs joined by a conjunction line (1226; 1124's element 3). Jury text shows the selected ones, the conjunction between them, and "(;/.)" as ";" before another and "." on the last; on an element, the printed number goes with the first selected one. An element may also have its own lead-in text, which the paragraphs finish (3218: "1. In the commission … of the crime, the defendant" / "[sold … property for value;]" / "[OR]" / "[acted together with another person …;]"); the lead-in carries the number and the paragraphs follow it.
- Groups with `bare: true` print their alternatives without brackets, each under its note (1304, 1305). Alternative paragraphs may be `bulleted: true` ("• […]", 1403). A pick-one-or-more whose connectors are "[(,/;)]" names a `punct` choice question for the separator (1353).
- `style: paren` labels items "(1)", "(2)" and keeps their printed letter case, since they continue a sentence (1121, 1701).
- `end: "(;/)"` (948) gives ";" before another element and nothing when last, as printed.
- Blocks that carry an erratum are exempt from the doubled-punctuation and list-end checks, so a recorded misprint is reproduced as printed (1002's "not guilty.].").
- A field may carry `possessive: "’s"` for "______’s <insert name of decedent>"; jury text is the value plus "’s".
- `conj` sets the list's conjunction (default `AND`); `style: alpha` (or `upper`) letters a sub-list, keeping each printed letter even when earlier items are left out (2044); only a label printed as a choice of letters, "(A/B)", is computed from the items given (1804); `plain: true` marks a numbered list of complete sentences (verdict-form directions) whose printed punctuation is kept and which gets no conjunction.
- A group printed after "AND [EITHER]" (3102: "AND [EITHER]" / "[2[A]. …]" / "[OR]" / "[2[B]. …]") shows "AND EITHER" before two or more alternatives and "AND" before one; letters printed in brackets in a label ("2[A]") are shown without them when alternatives are given together, and dropped with the letter when one is.
- An element end printed "(;/.) [or]" (3456, 3457: "[1. Was physically violent …(;/.) [or]]") is ";" before another included element, "; or" before the last and "." on the last.
- `continues: true` on a list resumes the list of the same style before it, after a nested sub-list (2045: element 3 after 2's A–C; 2140: (d)–(e) after (c)'s bullets; 450, where the earlier list ends inside an optional block; 2748, where an optional block opens on the continuing list, "[4A. …" / "4B. …" / "AND" / "5. …]"). Numbering picks up where that list stopped; a list just before the continuation doesn't end the elements when the continuation has items, and a bracketed conjunction in the resumed list shows only before its overall last item. Notes and `keepCase` paragraphs that finish an element may come between (2765: "2. …:" / "<(a)(1)> [took …;]" … / "[AND 3. …]").
- `style: bullet` makes a bullet sub-list whose items are elements, with computed ends and printed conjunctions (2140, 2141: "• …;" / "[AND]" / "• …(;/.)"). Items labeled "(a)" are lettered and kept as printed. The drafter treats bullets and "(a)" lines as elements only inside an open element list.
- Bracketed alternatives of one element printed without notes ("[1A. …;]" / "[OR]" / "[1B. …;]", 520, 2181) form a group, so that given together they read "1A. …; OR 1B. …". A group's `when` condition gives or omits it without adding brackets (2181's 3A–3C, given only for section 2800.2). A label printed "[3/4]." is computed like any number.
- A paragraph with `keepCase: true` finishes the sentence of the list above it and keeps its printed lowercase start (2220: "1. …;" … "3. …;" / "then you may …"). A list with `keepCase: true` finishes the sentence before it, and its items keep their printed lowercase (1160: "… use only and" / "1. has a floor area …").
- Unbracketed alternatives of one element printed back to back ("5A. …;" / "5B. …;", chosen by the note before them, 2302 and seven others) form a `bare` pick-one group. Where the note allows both ("give both 1A and 1B … Otherwise, give either", 2917), the group is pick-one-or-more with no `or`: alternatives given together keep their letters with nothing printed between them. A label such as "(4/5)A" or "(4/5/6)" (2300) or a blank "[______. …]" (2352, 2364, 2370, "sequentially number them") is computed like any number. In a bare group an element may print its number outside its bracket (`label: outside`, "5A. […]", 2432).
- An optional block with `joined: true` opens mid-paragraph: its first paragraph continues the line before it, in source and in jury text (2330: "…substance. [Thus, the defendant is guilty … that:").
- `strayClose: <erratum>` on a `with-and` element prints "2. ][text]" for "2.] [text]" (2441).
- Alternative paragraphs may print their end after the bracket (`endOutside`, "[…](; [or]/.)") with the conjunction built into the end: "(; [or]/.)" gives ";" before another chosen paragraph, "; or" before the last and "." on the last; "(; or/.)" gives "; or" before another (2572, 2578). 2952 prints the end in square brackets, "[; or/.]", read as "(; or/.)" (a normal printed form, not a misprint; attorney review 2026-11-30). "(./;)" may also be printed after the bracket (2840: "[The defendant acted with the intent to … in this case](./;)" / "[OR]" / "[…]"). Such a block may have no conjunction line (`or` omitted) and, with `keepCase`, start lowercase when it finishes the sentence before it (2572: "2. … (he/she) was" / "on a public street or highway; or" …).
- A label printed "(2A/1)" (2623) reads "2A" when an unlettered element comes before it, and otherwise takes the computed number. A bracket may span elements with a conjunction line between them (2624: "[3. …;" / "AND" / "4. ….]").
- The built-in flag `@repeat` is always false; it guards printed "<Repeat for each …>" placeholder lines (1850, 1851, 2125, 2126, 2540, 3100, 3101). The copies come from a `repeat` item (§4.8).

### 4.7 Errata and links to other instructions

```yaml
errata:
  - id: e1
    kind: spacing          # spacing | punctuation | wording | structure | title | other
    note: "CALCRIM prints no space before “created” … Reproduced as printed."
    evidence: "calcrim-2026 p. 1925"
    status: confirmed      # proposed (by tooling) | confirmed (maintainer checked the PDF)
    audience: internal     # optional: a markup misprint that never reaches jury text; never shown to users
related:
  - { id: "2670", kind: reference, reason: "…" }
  - { id: "2241", kind: definition, terms: [driver, driving] }
  - { id: "875", kind: lesser_included, bench_note: "• Assault With a Deadly Weapon. Pen. Code, § 245." }
```

Errata record suspected misprints and **never change jury text** (spec, Template format: Errata).
- An `{erratum: id}` inline node marks the spot. A rendered block lists the errata anchored in it, and `RenderResult.errata` lists those that apply to the output, plus every `title` erratum.
- Unbalanced official markup uses `unclosed: id` / `unopened: id` on an `opt` or `choice`/`any` node, an optional block, an optional element, or a group alternative. Source mode leaves out that bracket or parenthesis, so the round trip still matches, while jury mode uses the well-formed tree. A stray closer with no partner is `{erratum: id, printed: "]"}`. Both forms need a `structure` erratum.
- Validation: ids are unique and resolve; every non-title erratum is anchored at least once; a title erratum is never anchored.

**Show an erratum only when the flaw reaches the user's document** (attorney review, 2026-11-30):
- `audience: internal` marks a misprint in markup that never reaches jury text: a stray or missing bracket or parenthesis, a misprinted hint, extra slashes in a list (723, 830, 917, 1144, 1243, 1244, 1301, 1700 e1). It stays in the template for the round trip and for maintainers; `RenderResult.errata` and block `errata` never list it. Errata confirmed before this review keep showing (owner, 2026-11-30: better to over-display than under-display).
- `position: last` / `position: not-last` on an `{erratum}` node inside an element or alternative paragraph shows it only when that element ends its list, or only when another follows. A list-end punctuation misprint matters only in one of the two: 840's element 2 printed “.” is wrong only when element 3 follows (`not-last`); 890's element 5 printed “;” and 948's “(;/)” are wrong only when last (`last`). In a group, "last" is the final element of the last selected alternative (2997: 3A without 3B).
- `if: <condition>` on an `{erratum}` node shows it only when the condition holds (640: `if: "!i_can_accept_verdict"`, the comma printed outside the brackets gives “murder,.” only when the clause is left out).
- `andUnclosed: <erratum>` on an element: its conjunction's bracket never closes. Source prints "[AND" (1144: "[AND" / "6. …" read as "[AND]" / "6. …", element 6 required).
- A drafter note's `after` holds punctuation printed right after it that goes with it, source only (1500: "<insert date of conviction>. <Repeat for each prior conviction alleged>.").

Links: `definition` needs `terms`, `lesser_included` needs `bench_note` (the verbatim Bench Notes entry), and a link can't point to its own instruction. A link without a kind is a plain reference.

### 4.8 Repeatable content (ADR 0008)

Content CALCRIM means to repeat "as needed" is a `repeat` node naming a count question:

```yaml
questions:
  - { id: priors, type: count, min: 1, prompt: "How many prior convictions are alleged?" }
  - { id: entered, type: boolean, each: priors, prompt: "Include “for which judgment was entered”?" }
body:
  - elements:
      - repeat: priors
        and: "[AND]"          # conjunction for copies past the printed ones
        copies:               # as printed: source mode prints exactly these
          - { n: "1", label: bracketed, end: "(;/.)", text: [ … ] }
  - [ { opt: [ "AND ", { note: "Repeat for each prior conviction alleged" }, "." ], if: "@repeat" } ]
```

- **Forms.** An element-list item (`copies` are elements; optional `and`), a block (`copies` are blocks), or an inline node (`copies` are inline content; optional `between`, default " ").
- **Count questions.** `type: count`, `min` (≥ 0), optional `max`. The answer is a number. An unanswered count gives `min` copies and is reported unanswered; answers outside the range are clamped. Conditions test it with `q>n`.
- **Copies.** Jury copy k uses printed copy k; later copies reuse the last printed copy. In an element list, a later copy takes the next number and, if it has no conjunction, the repeat's `and`. A printed copy's bracket is `if: "@copy"` (always true).
- **Per-copy answers.** Questions marked `each: <count>` and every `text.<id>` field inside the copies are answered per copy, stored as `<id>#<k>` in `answers` and `text` (`date_conviction#2`). People, pronouns and `count` stay shared. Annotated origins carry the `#k` key.
- **Rendering.** `expandRepeats(template, answers)` replaces each repeat with its copies, renaming per-copy questions and fields, before rendering; the renderer never sees a `repeat` node.
- **Suggestions from the count.** A boolean or choice question may carry `suggest: { when: "priors>1", then: …, else: … }`. `when` may test any questions (2980: "[either]" is suggested when both intents are picked; "[a] statement[s]": "[a]" is suggested when the plural isn't; 333: "expert[s]" from "(A witness/Witnesses)"); nothing is suggested until they are answered (a multi counts as answered once something is picked). `suggestAnswers` returns it for the user to confirm (QUESTIONS Q12).
- **Validation.** Per-copy questions and fields are used only inside their repeat; `@copy` only inside a repeat; repeats don't nest; a count question governs one repeat; `each` names a count question.

## 5. Rendering engine

### 5.1 API (`@cali-corral/engine`)

```ts
renderSource(t: Template): string[]                      // source mode, canonicalized
render(t: Template, input: RenderInput, mode?: "jury" | "annotated"): RenderResult
toPlainText(r: Rendered, opts?: { title?: boolean }): string
validateTemplate(json: unknown): ValidationIssue[]       // schema + semantics
parseTemplateYaml(text: string): Template
suggestAnswers(t: Template, input: RenderInput): Record<string, Answer>  // e.g. a/an
```

`RenderInput` is `{ answers, people: { [role]: { name, title, agency, pronouns } }, count?, text? }`. `RenderResult` has `blocks` (kind `p` / `bullet` / `element` / `conj`, with `number`, `label`, `depth` and `runs`), plus `missingFields`, `unanswered` and `relevant`. Unanswered choices render as their source markup and missing fields as `______`, so a preview never hides a gap and property tests catch any.

Notes for callers (the app):
- Show exactly the questions in `relevant`; it changes as answers change.
- `errata` and block `errata` already leave out `audience: internal`; show what's listed.
- `suggestAnswers` results are defaults to offer for confirmation, never applied silently.
- The package entry also exports `parseTemplateYaml` and `validateTemplate`, which pull in `yaml` and `ajv`; browser code imports only the rendering modules (or a rendering-only entry point) so neither ships.

Annotated mode returns the same text with each run tagged `{question}`, `{field}` or `{person}` for highlighting and click-to-question in the preview. Rendering is a pure function: the property tests assert determinism and that jury and annotated text are identical.

### 5.2 Question and answer model

Answers are `boolean` (boolean questions), an option id (choice) or an array of option ids in any order (multi; rendered in template order). Case facts (people, count, free text) are not answers; they come from the case model and are bound to template roles per instruction (§7).

### 5.3 Pronoun binding and agreement

A pronoun node renders the bound person's pronoun: `he` → first form, `she` → second, `they` → a printed third form if present (`(he/she/they)`), else derived: he/she → they, him/her → them, his/her → their, his/hers → theirs, himself/herself → themselves (capitalization preserved). Validation rejects pronoun nodes whose they-form can't be derived. Verbs that must change for they/them are annotated with `agree` nodes (`(he/she) was` → `they were`); `onlyIf` handles "(he/she/[or] someone else) was", which stays singular when another subject is selected. A property check flags "they is/was/has/does". A pronoun that refers to whichever person a choice picked carries `follows: {q, roles}`: role `roles[i]` for option i (601: "(The defendant/<principal>) acted willfully if (he/she) …"); until `q` is answered it uses its own `pronoun`. A pronoun or `agree` node with `pluralIf: <condition>` takes its plural form whenever the condition holds, whatever the person's pronouns ("The perpetrator[s] … (He/She/They) (has/have)", 3261; "(A witness/Witnesses) … (his/her/their)", 333).

### 5.4 Element lists, separators and "AND"

- Included positions are the elements whose `if` holds plus groups with at least one selected alternative. They are numbered 1…n.
- An end of `;`, `.` or `(;/.)` becomes `;` on every position but the last and `.` on the last; other printed ends are kept.
- The conjunction paragraph goes before the last position when there are at least two and that element has a printed conjunction (`and`). None is invented where CALCRIM prints none.
- Groups: with one alternative selected, its elements are numbered as ordinary consecutive elements; with several, each element keeps its printed label re-based on the group's number (`1A`, `1Bi`) and alternatives are separated by the group's conjunction. Groups can't be last (validated).
- Series connectors in `any` nodes (§12, item 1): the conjunction precedes the last selected item when the node has comma connectors (commas after each non-last item when three or more are selected) and precedes every non-first item otherwise.

### 5.5 Jury text cleanup

Spaces left by omitted content are collapsed; no space is kept before `. , ; : ) ] ? ! ” ’` (except a period starting a number, ".50 BMG") or after `( [ “ ‘ /`; paragraphs are trimmed; the first letter of every paragraph and element is capitalized (§12, item 2). Paragraphs with no letters or digits left are dropped. A comma left doubled because optional text between two printed commas was omitted loses its second copy (spec rendering rule 10, attorney-approved 2026-11-22).

## 6. Verification

1. **Validation**: JSON Schema, then semantics: unique ids; every reference resolves; condition syntax and types (`q=opt` on choice questions, etc.); option counts match; connectors only inside `any`; derivable they-forms; declared roles; groups never last; unused questions rejected.
2. **Round-trip** (`test/roundtrip.test.ts`): `renderSource(t)` equals the extracted body exactly; title, source file, revision line and `body_sha256` match the record.
3. **Property tests** (`test/property.test.ts`): 500 random answer sets per template (fixed seed, fictional data, random he/she/they), each checked for leftover `[ ] < >`, slash alternatives or choices, blanks, `*`; doubled spaces or punctuation; space before punctuation; letter directly before `.5`-style numbers; every block starting with a capital; every element list ending with `.` (or `:` introducing a sub-list); no unanswered questions or missing fields; they/them agreement; determinism. Plus **markup consistency**: every computed `;`/`.` and AND placement must be one the printed markup allows (`;` never last, `.` always last, an unbracketed `AND` on a required element only when it is last, a conjunction only before an element that prints one).
4. **Goldens** (`test/golden.test.ts`): approved renders in `tests/golden/<n>/<case>.{input.json,txt}` must match exactly. `pnpm --filter @cali-corral/engine candidates` writes minimal, maximal and mixed candidates to `tests/golden/candidates/` with a `REVIEW.md` for attorneys (including review notes such as paragraphs lacking closing punctuation). Candidates are never promoted automatically; the test also checks candidates are current.
5. **Extraction unit tests** (pytest) cover normalization and segmentation rules.

## 7. Case file format v1

A case file is UTF-8 JSON, saved and opened as a real file (`.calcorral.json`), optionally encrypted. Browser storage holds a working copy only.

```json
{
  "format": "cali-corral/case",
  "version": 1,
  "id": "9b2f…",                       // random UUID
  "created_at": "2026-11-20T18:00:00Z",
  "updated_at": "2026-11-20T19:30:00Z",
  "app_version": "1.0.0",
  "corpus": { "release": "2026-10", "corpus_version": "2026-10.4" },
  "caption": null,                      // asked only at export:
  // { "court": "…", "case_number": "…", "title": "People v. …", "proposing_party": "Defendant" }
  "people": {
    "p1": { "name": "Avery Example", "pronouns": "they" },
    "p2": { "name": "Jordan Sample", "title": "deputy sheriff", "agency": "…", "pronouns": "she", "doe": false }
  },
  "defendant": "p1",
  "counts": [{ "id": "c1", "number": "1", "charge": "Pen. Code, § 243(b)" }],
  "instructions": [
    {
      "uid": "i-1", "id": "945",
      "template_hash": "sha256 of compiled template JSON",
      "source_revision": "New January 2006; Revised … February 2025",
      "count": "c1",
      "bindings": { "officer": "p2" },
      "answers": { "felony": true, "defense_kind": ["self"] },
      "text": { "duties": "…" },
      "status": "in_progress",          // derived but cached: complete | in_progress
      "edit": null,                     // { "base_text_sha256": "…", "text": "…", "citations": ["…"] }
      "override": null                  // id of a local override applied (§9)
    }
  ],
  "special_instructions": [{ "uid": "s-1", "title": "…", "text": "…", "citations": ["…"] }],
  "order": ["i-1", "s-1"]
}
```

- People are entered once and bound per instruction (`bindings`); `doe: true` marks protected names (rendered as entered, e.g. "Jane Doe").
- `edit` stores the user's hand-edited plain text and the hash of the generated text it was based on, so the app can show a diff and the "modified" flag; when present, the app flags a possible special instruction (rule 2.1055) and asks for citations.
- Unknown fields are preserved on save (forward compatibility).
- Encrypted envelope (WebCrypto): `{ "format": "cali-corral/case-encrypted", "version": 1, "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<b64>" }, "cipher": { "name": "AES-GCM", "iv": "<b64>" }, "ciphertext": "<b64 of the JSON above>" }`. A wrong passphrase fails authentication; there is no recovery.

## 8. Freshness manifest v1

Served from the app's origin at a stable URL (`/corpus/manifest.json`) with a short cache lifetime. Not signed (ADR 0009).

```json
{
  "format": "cali-corral/manifest",
  "version": 1,
  "corpus_version": "2026-10.4",
  "published_at": "2026-11-20T18:00:00Z",
  "source_release": {
    "id": "2026-10",
    "label": "CALCRIM 2026 edition with October 2026 supplement",
    "files": [{ "url": "https://courts.ca.gov/…/calcrim-2026.pdf", "sha256": "…" }]
  },
  "expected_next_release": { "meeting": "2027-02", "warn_after": "2027-03-31" },
  "engine": { "template_schema": 1, "min_app_version": "1.0.0" },
  "instructions": [
    {
      "number": "945",
      "title": "Battery Against Peace Officer (Pen. Code, §§ 242, 243(b), (c)(2))",
      "status": "current",              // current | superseded | revoked | not_encoded | reserved
      "review": "machine-checked",      // machine-checked | reviewed
      "open_flags": 0,
      "source_revision": "New January 2006; Revised … February 2025",
      "body_sha256": "…",               // official text hash: detects text-only changes precisely
      "template_hash": "…",
      "file": "t/945.3f9c1a.json"       // content-hashed compiled template
    }
  ],
  "flags_file": "flags.8a1b.json",
  "pending_fixes_file": "pending.77c2.json"
}
```

Integrity (ADR 0009): `template_hash` is the SHA-256 of the compiled template file, which is also in its file name; the flags and pending-fixes file names carry their hashes the same way. The app checks each downloaded file against its hash (WebCrypto SHA-256) and installs a new corpus only when every file checks out, otherwise keeping the last good one. It refuses a manifest whose `corpus_version` or `published_at` is older than the installed one. There is no signature: while the checking code comes from the same origin as the files, it would add little. Signing (Ed25519, key kept off CI) may be added later as an optional field if the corpus is ever served apart from the app.

Status rules (spec §7): if `body_sha256` of a newer release differs from the encoded template's, the instruction is `superseded` and export is blocked until the user overrides; a supplement revision marked as bench-notes-only (the supplement's `*` legend) leaves `body_sha256` unchanged, so the instruction stays current. Offline, the app compares its corpus date with `expected_next_release.warn_after`.

## 9. Local override patch format v1

A local fix to a template, stored in the browser and exportable:

```json
{
  "format": "cali-corral/override",
  "version": 1,
  "id": "o-…",
  "instruction": "945",
  "base_template_hash": "…",
  "created_at": "…",
  "patch": [{ "op": "replace", "path": "/body/3/0", "value": "…" }],
  "note": "Element 2 should also offer …",
  "upstream": { "report_id": null, "status": null }
}
```

- `patch` is RFC 6902 JSON Patch against the compiled template JSON. It applies only when `base_template_hash` matches the installed template; the result must pass `validateTemplate` and the round-trip check against the installed extracted text before it is used. (Overrides that intentionally diverge from the official text, e.g. user-edited wording, belong in the case file's `edit`, not here.)
- When the upstream template changes, the app offers: keep mine (re-base if the patch still applies), switch to upstream, or compare.
- The same patch body is what "Propose the fix" sends to the relay.

## 10. Submission relay API v1 (contract only)

Same-origin JSON over HTTPS; written against the Fetch API; GitHub is an implementation detail behind it. Requests never contain rendered text or case data: the schemas below have no field that could hold them, and the relay rejects unknown fields.

| Method and path | Body | Success |
| --- | --- | --- |
| `GET /api/v1/challenge` | — | `200 { algorithm, challenge, salt, signature, maxnumber }` (ALTCHA proof of work) |
| `POST /api/v1/flags` | `{ instruction, template_hash, corpus_version, category: "wording" \| "missing_option" \| "wrong_condition" \| "other", note, contact_email?, pow }` | `201 { report_id }` |
| `POST /api/v1/fixes` | `{ instruction, base_template_hash, corpus_version, patch, note, contact_email?, pow }` | `201 { report_id }` |
| `POST /api/v1/encoding-requests` | `{ instruction, corpus_version, note?, pow }` | `201 { report_id }` |
| `GET /api/v1/reports/{report_id}` | — | `200 { report_id, status: "open" \| "fixed" \| "declined", url? }` |

Limits: body ≤ 64 KB, `note` ≤ 4,000 characters, `patch` ≤ 200 operations. Errors: `400` schema, `403` bad proof of work, `413` too large, `422` patch doesn't apply or fails validation, `429` rate limited (`Retry-After`). Fixes that pass automated checks appear in `pending_fixes_file`; report status is also published in `flags_file`, so the app can poll without calling the relay.

## 11. Versioning and migration

- **Template schema** (`schema: 1`). The engine declares the schema versions it supports; the manifest says which one a corpus uses. Because all templates live in this repo, a breaking schema change ships with a migration script and a single PR converting every template, and bumps `schema`.
- **Question ids** are the contract with saved answers. Changing a question's meaning requires a new id; removed questions are dropped from answers with a notice; new questions start unanswered so the instruction shows as incomplete. A future `aliases` field can map renamed ids.
- **Case files** carry `version`; the app runs an ordered chain of migrations (v1→v2→…) on open and never deletes unknown fields. Each instruction records `template_hash` and `source_revision`, so after a corpus update the app can show which instructions changed and the before/after text.
- **Extracted records** carry `record_version`; the layout cache is versioned (`layout-v1-…`). Extraction is reproducible from the PDF hashes in `sources.json`.
- **Corpus version** is `<release>.<n>`, incremented on every published change.

## 12. Interpretations of CALCRIM markup (attorney-reviewed)

Rendering must produce text the official markup allows. In a few places the markup underdetermines the result, and the engine applies a rule (ADR 0005). **A practicing attorney reviewed and approved all seven on 2026-11-22.** Their note on item 7 is recorded below it:

1. **Series connectors.** `[,]`, `[or]`, `[and]` are treated as punctuation for whichever items are kept, not as tied to the item they are printed beside (`[and]` is often printed only before the last item). Without comma connectors, the conjunction repeats ("A or B or C"). A word connector may be printed with a space inside its bracket, "[or ]" (1704, 3224–3231) or "[ or]" (3218); it is the same connector and source prints it as printed.
2. **Capitalization.** The first letter of every paragraph and element is capitalized, so a lowercase alternative chosen first reads correctly ("Defense of another is a defense to …").
3. **AND inside an optional element** (`[AND` / `4. …]`) is used only when that element is last, like `[AND]`.
4. **Alternative groups**: numbering as described in §5.4 (with only 1B chosen, its two parts become elements 1 and 2).
5. **Computed punctuation with nothing selected**: `[or socioeconomic status] (./,)` renders no punctuation when the item is omitted.
6. **Pronoun they-forms**: "themselves" for one person was chosen by the owner (QUESTIONS.md Q3); attorneys should still confirm the derived forms read correctly.
7. **Literal faithfulness where the official text has a flaw** (missing space in 2670, sentence ending inside an optional bracket in 3517, repeated "or" in 200): reproduced as printed, flagged in the review notes.

   *Attorney feedback (2026-11-22):* stay as close as possible to what the CALCRIM PDFs print, even where it looks like a typo. The missing space in 2670 stays in jury text. Errata should be used heavily whenever the system suspects a typo or misprint. Errata record and display a suspected flaw. They never correct the rendered text (spec, Template format: Errata).

   This doesn't affect the canonical spacing rules in §3. Those remove gaps that the PDF layout introduced *during extraction* (glyph gaps after brackets, spaces after slashes), not spacing CALCRIM prints. Where it's unclear which of the two a gap is, the gap is kept as printed and an erratum is proposed.
