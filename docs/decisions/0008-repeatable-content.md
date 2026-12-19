# 0008. Repeatable content

Date: 2026-12-18 · Status: accepted (owner asked for it to be built before anything else major, 2026-12-18)

## Context

Some instructions mean "as many as needed". CALCRIM marks this in three ways:

- **A placeholder after one copy.** "[1.] A violation of ______ …(;/.)" is followed by "[AND <Repeat for each prior conviction alleged>.]" (1850, 2125, 2126, 2540, 3100, 3101). 1851 prints two copies and then "[AND 3. <Repeat …>.]".
- **A drafter note after the content.** A sentence ends "… on ______ <insert date of conviction>. <Repeat for each prior conviction alleged>." (1500, 1551, 765). A paragraph is followed by "<Repeat this paragraph for each offense requiring a specific mental state.>" (3426, 3428). The owner decided that 1551 repeats its bullet and 765 its paragraph; 1500 repeats the sentence within element 3A (QUESTIONS Q13).
- **Identical printed copies.** 3517, 3518 and 3519 print the "______ is a lesser crime of ______ [charged in Count ______.]" paragraph three times.

Until now, each case allowed only the copies CALCRIM prints: one prior conviction (two in 1851), one offense, or at most three lesser/greater pairs. Cases with more priors are routine, so the user would have had to edit the exported document by hand.

## Decision

- **A count question** (`type: count`, with `min` and an optional `max`) asks how many copies to give. Its answer is a number. Conditions can test it with `q>n`.
- **A `repeat` node** holds the copies exactly as printed, in one of three forms:
  - an item in an element list (its copies are elements, and `and` gives the conjunction for copies past the printed ones)
  - a block (each copy is one block)
  - an inline node (each copy is inline content, and `between` separates copies, default " ")
- **Source mode prints the printed copies**, so the round trip is unchanged. A printed placeholder line stays in the template behind `@repeat`, which is always false: it is markup, not content.
- **Jury copy k uses printed copy k.** Copies past the printed ones reuse the last printed copy. In an element list they take the next number and the repeat's `and` (1851: "1. …;" / "2. …;" / "AND" / "3. …."). The bracket around a printed copy (3517's "[…]") is `if: "@copy"`, a built-in flag that is always true.
- **Each copy has its own answers.** A question marked `each: <count question>`, and every `text.<id>` blank inside a copy, is asked separately per copy. The engine stores them as `<id>#<k>`, for example `date_conviction#2`. People, pronouns and the instruction's count number stay shared.
- **The engine expands repeats before rendering** (`expandRepeats`). The renderer then sees an ordinary template, so numbering, conjunctions and end punctuation follow the existing rules unchanged.
- **Validation:**
  - Per-copy questions and fields may be used only inside their own repeat.
  - `@copy` belongs only inside a repeat.
  - Repeats don't nest.
  - Each count question governs exactly one repeat.

## Consequences

- Fifteen instructions can now produce any number of copies: 765, 1500, 1551, 1850, 1851, 2125, 2126, 2540, 3100, 3101, 3426, 3428, 3517, 3518 and 3519.
- The questionnaire asks the count first, then shows the per-copy questions and blanks once for each copy. Annotated-mode origins carry the `#k` key, so a highlighted run links back to its copy.
- Not covered:
  - 600's "repeat the relevant paragraphs for each victim" doesn't say which paragraphs, so it stays a manual edit.
  - 2307's "<…; repeat as necessary>" list of prior drug convictions prints three blanks with their own connectors, so it stays at three.
  - 540B prints no repeat marker, despite an earlier count; its two "other relevant factors" bullets belong to different lists.
- Wording that depends on the number of copies, such as 2125's "crime[s]" and "(the/each) alleged conviction", is still a question, but its answer is suggested from the count (`suggest`, QUESTIONS Q12). Suggestions were added conservatively, only where the wording plainly refers to the repeated items.
