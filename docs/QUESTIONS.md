# Open questions for the owner

Questions raised while working. Each says what was chosen in the meantime (the most conservative option). Resolved questions move to the bottom with the answer.

## Open

- **Q11. Flag a definition already given in an earlier instruction** (attorney, 2026-12-01, on the 1808 encoding review). When a user gives several instructions in a row, an optional (bracketed) definition may already have appeared in an earlier one: 1808's "[An *agent* is …]" is the attorney's example. The app should point that out at the point of choice, e.g. "*Agent* is already defined in CALCRIM No. ___ earlier in this set". The user still decides; the attorney expects they will usually include it anyway, but it becomes an active choice. This differs from Q4, which moved repeated definitions into a shared section and was dropped: nothing is consolidated or removed. **Meanwhile:** nothing; it's an app feature for the instruction-set screen (Phase 1 or later). Templates already mark these paragraphs as optional; they would also need the defined term tagged (e.g. `defines: agent`), which can be added when the feature is built. **Question:** when the feature is built, should the reminder name the earlier instruction, and should it also cover required (unbracketed) definitions, which the user can't leave out?


## Resolved

- **Q8, Q9. 1142, 1808 and 3184 hand-encoded** (attorney, encoding review page, 2026-12-01). Each printed misprint was read as the attorney chose and recorded as an erratum. 1142: the matter definition is one list of five kinds, with a comma-or-semicolon choice per gap. 1808: the italic headings are labels, the agent definition goes only with alternative C, element 2's duplicated version is kept and flagged when chosen, and the repeated artifice list is asked separately (pre-filled from the first). 3184: threat of unlawful injury combines with the force list, “on to someone else” is allowed and flagged, the duress bracket closes at the end of its paragraph, and “again” prints with an erratum.
- **Q7. A comma before omitted text that meets “;” or “.”** — never dropped: rule 10 covers only a comma followed by another comma. The text is reproduced as printed (1830–1832: “…family member,;”; 2306: “…crimes,.”; 640: “…murder,.”) with an erratum, shown only when the optional text is left out (owner, 2026-11-30).
- **Q10. 2962's unbalanced bracket** — the reliance defense's bracket closes after the burden paragraph that ends the instruction; the definitions and the burden paragraph are part of the defense, and the “]” after element 3 is the stray one (attorney and owner, 2026-11-30). Encoded with an internal erratum.
- **Q1. BlueOak-1.0.0 dev dependencies** — acceptable; added to CLAUDE.md's allowed licenses (owner, 2026-11-20).
- **Q2. Obvious typos in the official text** — settled by legal review (2026-11-22). The earlier owner approval of spacing-only corrections (2026-11-20) is superseded. **Never correct the official text, even an apparent typo**: 2670's missing space stays in jury text. Errata are used heavily to *record and display* suspected typos and misprints, never to change rendered text. See the spec, Template format: Errata.
- **Q3. They-form of reflexive pronouns** — "themselves" (owner, 2026-11-20). Already the engine's behavior.
- **Q6. Unusual element numbering** — answered by the attorney on the review sheet (2026-11-28): every element printed with a number keeps one, even alone and even when the number is printed in brackets ("[1.]"); text outside brackets, such as a printed "1.", is never dropped; numbers run in sequence and never skip (540B: 5A/5B, then 6A/6B). Affects 560, 561, 723, 540B, 540C and the 15 "[1.]" instructions (966, 1001, 1016, 1031, 1046, 1402, 1850, 2125, 2126, 2540, 2689, 2980, 3100, 3101, 3200). Spec rendering rule 11.
- **Q5. Rendering refinements made during drafting** — both approved by the attorney (2026-11-22): (1) an AND is used only where CALCRIM prints one, never added; (2) a comma printed before and after omitted optional text doesn't double (rule 10).
- **Q4. Consolidating repeated definitions** — dropped (owner, after talking with the attorney, 2026-11-22). The app won't move repeated definitions to a shared section; each instruction keeps its own definitions.
- **Contact address for the User-Agent** — the owner's address, supplied through `CALI_CORRAL_CONTACT` in a local `.env` (2026-11-20).
- **Default branch** — `master`; commit to it directly (2026-11-20).
- **One repo or two** — one monorepo (ADR 0001).
- **Committing PDFs** — no; commit extracted JSON only (ADR 0002).
