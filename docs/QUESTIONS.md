# Open questions for the owner

Questions raised while working. Each says what was chosen in the meantime (the most conservative option). Resolved questions move to the bottom with the answer.

## Open

- **Q7. A comma before omitted text that meets a semicolon** (2026-11-29). In 1830, 1831 and 1832, element 1C (2C in 1831) reads “…about another person[, or that person’s relative or family member,] [or to expose or connect (him/her/any of them) with a (disgrace/…)];”. The comma after “family member” is there for the optional phrase after it. When the relative phrase is given and the “[or to expose …]” phrase is not, the jury text reads “…or that person’s relative or family member,;”. Rule 10 drops a doubled comma in this situation, but it covers only a comma followed by another comma. 2306 has the same shape before a period: “…crimes>, [in violation of Health and Safety Code section[s] …].” reads “…crimes,.” without the optional phrase. **Meanwhile:** reproduced as printed (“member,;”) with an erratum in each instruction. **Question:** may rule 10 also drop a comma that, once omitted text is gone, sits directly before “;” or “.”? Then the text would read “…family member;”.
- **Q8. 1808 (organized retail theft) needs hand encoding** (2026-11-29). It's the only instruction with italic alternative headings and no angle brackets. It also has a definition paragraph between alternatives C and D, and a sub-list under D's element 2 whose first two items are printed identically (PDF p. 1274, lines 2–8). On top of that, one of the “In deciding” paragraphs has an unclosed bracket, the sentencing-factor note has mixed italics, and an italic hint follows the blank after a comma (“Counts ______, *list counts…*,”). **Meanwhile:** left undrafted for a maintainer to encode, like 1142. **Question:** none for the owner unless the duplicated sub-item is thought to be intended; it will be recorded as an erratum.

## Resolved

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
