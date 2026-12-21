/**
 * Template format v1.
 *
 * A template is authored as YAML (corpus/templates/<number>.yaml) and has the
 * same structure as the compiled JSON. The JSON Schema in
 * `schema/template.schema.json` is the normative definition; these types
 * mirror it.
 */

export const TEMPLATE_SCHEMA_VERSION = 1;

// ---------------------------------------------------------------------------
// Inline content

/** Inline content: literal text or an inline node. */
export type Inline = string | InlineNode;

export type InlineNode =
  | EmNode
  | FieldNode
  | OptNode
  | ChoiceNode
  | AnyNode
  | SepNode
  | PronounNode
  | AgreeNode
  | NoteNode
  | ErratumNode
  | RepeatInline;

/** Emphasized text (italic in the official text). Source: `*text*`. */
export interface EmNode {
  em: Inline[] | string;
}

/**
 * A fill-in blank. Source: `______` followed by ` <hint>` when a hint exists.
 *
 * `field` is a binding path:
 * - `count` — the count number this instruction is given for
 * - `<role>.name` / `<role>.title` / `<role>.agency` — a person bound to a role
 *   declared in `people`
 * - `text.<id>` — free text entered for this instruction
 */
export interface FieldNode {
  field: string;
  hint?: string;
  /** Source shows only the hint, with no drawn blank (rare). */
  noBlank?: true;
  /**
   * A possessive printed right after the blank, before its hint:
   * "______’s <insert name of decedent>". Jury text: the value + this.
   */
  possessive?: string;
  /**
   * The hint as the official text prints it without angle brackets, verbatim
   * and including what separates it from the blank (1808: ", *list counts
   * charged under* (*a*)(*1*), …"; 540B: " *insert felony …*"). Source: the
   * blank, then this. Never jury text; `hint` is the plain label.
   */
  printedHint?: string;
}

/**
 * Attributes for markup the official text prints unbalanced. Each names a
 * "structure" erratum. Source mode leaves out the missing bracket or
 * parenthesis so the round trip still matches the official text; jury mode
 * uses the well-formed tree.
 */
export interface Unbalanced {
  /** The official text has no closing bracket/parenthesis here. */
  unclosed?: string;
  /** The official text has no opening bracket/parenthesis here. */
  unopened?: string;
}

/** Optional (bracketed) content. Source: `[...]`. */
export interface OptNode extends Unbalanced {
  opt: Inline[] | string;
  if: Condition;
}

/**
 * Pick exactly one alternative. Source: `(a/b/c)`.
 *
 * Either `choice` names a question (type "choice") whose options map to these
 * alternatives by position, or `when` gives one condition per alternative and
 * the first that holds is used (for punctuation and capitalization that
 * follow from other choices, e.g. `(./,)` or `(Y/y)ou`). If no condition
 * holds, nothing is rendered: used where the punctuation belongs to an
 * omitted optional item, as in `[or socioeconomic status] (./,)`.
 */
export interface ChoiceNode extends Unbalanced {
  choice?: string;
  when?: Condition[];
  /**
   * At least two, except a group printed in parentheses with one alternative,
   * "([or] threat of unlawful injury to)" (3184): that one takes `when`.
   */
  options: (Inline[] | string)[];
  /**
   * Printed without parentheses: `a/b`. Used inside brackets for an optional
   * pick-one such as `[grand/petty] theft`.
   */
  bare?: true;
  /**
   * Linked question: when the answer to choice question `q` is one of `map`
   * (map[i] is the option id of `q` that this node's option i corresponds to;
   * "" for none), that option is used and `choice` isn't asked. Otherwise
   * `choice` is asked as usual. Avoids asking the same thing twice when an
   * element repeats a subset of an earlier list.
   */
  link?: { q: string; map: string[] };
}

/**
 * Pick one or more alternatives. Source: `(a/ [or] b/ [or] c)`.
 * Connectors inside options are `sep` nodes.
 */
export interface AnyNode extends Unbalanced {
  any: string; // question id (type "multi")
  options: (Inline[] | string)[];
  /** Printed without parentheses, inside brackets: `[a/[or] b]`. */
  bare?: true;
  /**
   * The user may select none, and then nothing is rendered: 3184's force list
   * when only the threat of unlawful injury that follows it is used.
   */
  optional?: true;
  /**
   * The official text prints no "/" before option `before` (0-based), and
   * `erratum` (kind "structure") records it: 1808's "(sell[,]/[or]
   * exchange[,] [or] return)", read as three options. Source joins those two
   * options with nothing; the option's own text carries the printed space.
   */
  slashMissing?: { before: number; erratum: string };
  /**
   * For series connectors printed "[(,/;)]": the choice question (options ","
   * and ";") that picks the separator (1353).
   */
  punct?: string;
}

/**
 * A connector inside an `any` option, bracketed in the source: `[or]`, `[and]`,
 * `[,]`, `[and/or]`. Shown according to which options are selected (see the
 * technical design, "Series connectors").
 */
export interface SepNode {
  sep: string;
  /**
   * Source text when the connector isn't printed in brackets of its own:
   * "or" for "[or any other article, equipment, or machine]" (1142), where it
   * shares its option's bracket.
   */
  printed?: string;
  /**
   * For a "(,/;)" connector: the choice question (options "," and ";") that
   * picks this gap's separator, asked per gap rather than once per list (1142).
   * For a "(and/or)" connector: the choice question (options "and" and "or")
   * that picks the list's conjunction (1551: "(felony arson/ [(and/or)] felony
   * unlawfully causing a fire)").
   */
  punct?: string;
  /** The connector is printed in italics, "[*or*]", as in a defined phrase (821, 2502). */
  italic?: true;
}

/**
 * A pronoun alternative bound to a person. Source: `(he/she)`, `(his/her)`,
 * `(He/She)`, etc. `forms` are the printed alternatives, masculine first.
 */
export interface PronounNode {
  pronoun: string; // role id, or "defendant"
  /** Printed alternatives: masculine, feminine, and optionally they-form. */
  forms: string[];
  /**
   * Printed without parentheses (`he/she`), as the first option of a larger
   * alternative such as `(he/she/[or] someone else)`.
   */
  bare?: true;
  /**
   * The pronoun refers to whichever person a choice question picked: role
   * `roles[i]` for the question's option i (601: "(The defendant/<principal>)
   * acted willfully if (he/she) …"). Until it is answered, `pronoun` is used.
   */
  follows?: { q: string; roles: string[] };
  /**
   * Plural whenever this condition holds, whatever the person's pronouns:
   * "The perpetrator[s] … if: (He/She/They) (has/have) …" (3261), where the
   * pronoun and verb follow the "[s]" switch. Otherwise as usual.
   */
  pluralIf?: Condition;
}

/**
 * A word whose form agrees with a person's pronouns. Source prints `sg`
 * (the official text); jury mode prints `pl` when the person uses they/them.
 */
export interface AgreeNode {
  agree: string; // role id
  sg: string;
  pl: string;
  /** The official text prints both forms as alternatives: `(sg/pl)`. */
  alt?: true;
  /**
   * Use the plural form only when this condition also holds — e.g. for
   * "(he/she/[or] someone else) was", only when "someone else" isn't selected
   * (the verb agrees with the nearer subject).
   */
  onlyIf?: Condition;
  /**
   * Plural whenever this condition holds, whatever the person's pronouns:
   * "The perpetrator[s] … if: (He/She/They) (has/have) …" (3261), where the
   * pronoun and verb follow the "[s]" switch. Otherwise as usual.
   */
  pluralIf?: Condition;
}

/**
 * Marks where a suspected typo or misprint in the official text sits. It never
 * changes jury text; the app shows the erratum beside the text. `printed` is
 * stray markup the official text prints (e.g. an unmatched `]`): source mode
 * emits it, and jury mode omits it like any other markup.
 */
export interface ErratumNode {
  erratum: string;
  printed?: string;
  /**
   * Show the erratum only when the flaw reaches the jury text (attorney
   * review, 2026-11-30): "last" when the element or alternative paragraph it
   * sits in ends its list, "not-last" when another follows it. Applies inside
   * elements and alternative paragraphs only.
   */
  position?: "last" | "not-last";
  /** Show the erratum only when this condition holds (640: the optional clause is left out). */
  if?: Condition;
}

/** A drafter note inside a paragraph. Source: `<text>`. Never rendered to the jury. */
export interface NoteNode {
  note: string;
  governs?: string[];
  /**
   * Punctuation printed right after the note that belongs to it and goes
   * with it (1500: "<Repeat for each prior conviction alleged>."). Source
   * only.
   */
  after?: string;
}

/**
 * Repeatable content (ADR 0008). CALCRIM prints one or more copies and means
 * "as many as needed": a sentence followed by "<Repeat for each prior
 * conviction alleged>" (1500), a paragraph (3426), three identical bracketed
 * paragraphs (3517), or an element followed by "[AND <Repeat …>.]" (2125).
 *
 * `repeat` names a "count" question (how many copies). `copies` holds the
 * copies as printed; source prints exactly these. Jury copy k uses printed
 * copy k, and copies past the printed ones reuse the last printed copy. Each
 * copy has its own answers to the questions marked `each: <repeat>` and its
 * own text fields (`text.<id>` inside a copy), stored as `<id>#<k>`.
 */
export interface RepeatBase {
  repeat: string;
}

/** A repeated sentence inside a paragraph (1500, 1551, 765). */
export interface RepeatInline extends RepeatBase {
  copies: (Inline[] | string)[];
  /** Jury text between copies (default " "). */
  between?: string;
}

/** Repeated paragraphs (3426, 3517): each copy is one block. */
export interface RepeatBlock extends RepeatBase {
  copies: Block[];
}

/** A repeated element in a numbered list (2125, 1851). */
export interface RepeatElements extends RepeatBase {
  copies: Element[];
  /**
   * The conjunction for copies after the printed ones when the copy reused has
   * none: "[AND]" (shown before the last element only), from the printed
   * placeholder "[AND <Repeat for each prior conviction alleged>.]".
   */
  and?: string;
}

// ---------------------------------------------------------------------------
// Blocks

export type Block =
  | string // a paragraph of plain text (shorthand)
  | Inline[] // a paragraph (shorthand)
  | ParagraphBlock
  | BulletBlock
  | NoteBlock
  | OptBlock
  | ElementsBlock
  | AltParagraphsBlock
  | RepeatBlock;

/**
 * Alternatives printed as separate bracketed paragraphs joined by a
 * conjunction line ("<Alternative A…>" / "[The person arrested committed
 * …(;/.)]" / "[OR]" / …). `alts` names a multi question. Jury text: the
 * selected ones, each its own paragraph, the conjunction between them; an
 * end of "(;/.)" becomes ";" before another selected one and "." on the last.
 */
export interface AltParagraphsBlock {
  alts: string;
  /** The conjunction line between alternatives; absent when the ends carry it ("(; [or]/.)", 2578). */
  or?: string;
  /**
   * The alternatives finish the sentence before them and start lowercase
   * (2572: "2. … (he/she) was" / "[on a public street or highway](; [or]/.)").
   */
  keepCase?: true;
  options: AltParagraph[];
  /** Each alternative is a bullet printed before its bracket: "• […]" (1403). */
  bulleted?: true;
}

export interface AltParagraph {
  note?: string;
  text: Inline[] | string;
  /**
   * Printed end: "(;/.)", "(./;)", ".", ";", "" or, with the conjunction built in,
   * "(; [or]/.)" (";" before another, "; or" before the last, "." last) and
   * "(; or/.)" ("; or" before another, "." last); 2952 prints it in square
   * brackets, "[; or/.]", read the same way (a printed form, not a misprint).
   */
  end: string;
  /** The end is printed after the bracket: "[…](; [or]/.)" (2572, 2578). */
  endOutside?: true;
}

export interface ParagraphBlock {
  p: Inline[] | string;
  /**
   * The paragraph finishes the sentence of the list above it and is printed
   * starting lowercase (2220: "If the People prove that:" / "1. …;" … "3. …;"
   * / "then you may …"). Its first letter is not capitalized, and the list
   * before it may end with its printed ";".
   */
  keepCase?: true;
}

/**
 * A bulleted list item. Source: `• ` + content. Dropped in jury mode when its
 * content renders empty (official bullets sit outside the brackets).
 */
export interface BulletBlock {
  bullet: Inline[] | string;
}

/** A drafter note standing as its own paragraph. Source: `<text>`. */
export interface NoteBlock {
  note: string;
  governs?: string[];
  /**
   * The note as printed when it isn't in angle brackets, verbatim (1808's
   * italic alternative headings: "*Alternative A—acted in concert to steal
   * merchandise*"). Source prints this instead of `<note>`.
   */
  printed?: string;
}

/** Optional content spanning whole paragraphs. Source: `[` … `]` around them. */
export interface OptBlock extends Unbalanced {
  opt: Block[];
  if: Condition;
  /**
   * The bracket opens mid-paragraph: the block's first paragraph is printed
   * on the same line as the paragraph before it (2330: "…a controlled
   * substance. [Thus, the defendant is guilty … that:" / "1. …" … "2. ….]]").
   */
  joined?: true;
}

/** A numbered element list. */
export interface ElementsBlock {
  elements: ElementItem[];
  /** Conjunction placed before the last element (default "AND"). */
  conj?: string;
  /** Numbering: "number" (1., 2., …; default), "alpha" (a., b., …) or "upper" (A., B., …). */
  /**
   * "paren" labels items "(1)", "(2)" with no period; such items continue the
   * sentence before the list, so they keep their printed letter case (1121).
   */
  /**
   * "bullet" is a sub-list printed with bullets whose items are elements, with
   * computed ends and conjunctions (2140: "• …;" / "[AND]" / "• …(;/.)").
   */
  style?: "number" | "alpha" | "upper" | "paren" | "bullet";
  /**
   * Numbers carry a printed prefix: "B" gives B1., B2., … for a list nested
   * under item B (507). Implies a nested list.
   */
  prefix?: string;
  /**
   * A numbered list of complete sentences (e.g. verdict-form directions), not
   * elements of a crime: printed end punctuation is kept, and a printed
   * conjunction is shown between included items (never added). Numbering is
   * still computed.
   */
  plain?: true;
  /**
   * The list continues the list of the same style before it, after a nested sub-list
   * (2045: "2. While falsely impersonating that person:" / "A. …" … "C. …(;/.)"
   * / "[AND]" / "[3. …]"). Numbering picks up where that list stopped, and the
   * sub-list's last item doesn't end the elements when this list has items.
   */
  continues?: true;
  /**
   * The items finish the sentence before the list and keep their printed
   * lowercase start (1160: "… for recreational or seasonal use only and" /
   * "1. has a floor area …").
   */
  keepCase?: true;
}

export type ElementItem = Element | NoteBlock | ElementGroup | RepeatElements;

/**
 * Labeled alternative versions of one element position, e.g.
 *
 *   <Alternative 1A—force with weapon>
 *   [1A. ...;]
 *   [OR]
 *   <Alternative 1B—force without weapon>
 *   [1Bi. ..., and
 *   1Bii. ...;]
 *
 * Source prints each alternative's note, then its elements in brackets, with
 * `or` (if any) printed between alternatives. `alt` names a choice question
 * (exactly one alternative) or a multi question (one or more, joined by OR).
 *
 * Jury numbering: the group occupies one element position N. With one
 * alternative selected, its elements are numbered as ordinary consecutive
 * elements. With several, each element keeps its printed label re-based on N
 * ("1A", "1Bi") and the alternatives are separated by the conjunction. When
 * the group is the last position, its final element takes the list's final
 * punctuation and the group's printed conjunction goes before it.
 */
export interface ElementGroup extends Unbalanced {
  alt: string;
  or?: string;
  options: ElementAlternative[];
  /**
   * Conjunction printed before the group, as for an element. "AND [EITHER]"
   * (3102) shows EITHER only when more than one alternative is given.
   */
  and?: string;
  /** Conjunction printed as its own line before the group's brackets. */
  andOutside?: true;
  /** The whole group is optional: source wraps conjunction + group in brackets. */
  if?: Condition;
  /**
   * Alternatives given together are numbered in sequence, each taking its own
   * number with its printed letters: 5A/5B, then 6A/6B (540B; rule 11). Used
   * where CALCRIM prints labels such as "(5A/6A)". In a lettered list the
   * printed letters are kept as printed (2044: "B(1)" stays "B(1)").
   */
  sequential?: true;
  /**
   * The group is given only when this holds. Unlike `if`, it adds no brackets:
   * for alternatives each printed in its own brackets that may all be left
   * out (2181's 3A/3B/3C, given only for Vehicle Code section 2800.2).
   */
  when?: Condition;
  /**
   * The alternatives are printed without brackets, each under its note
   * (1304: "<Alternative A…>" / "1. …" … "<Alternative B…>" / "1. …").
   */
  bare?: true;
}

export interface ElementAlternative extends Unbalanced {
  note?: string;
  elements: Element[];
}

export interface Element extends Unbalanced {
  /** Printed element number in the official text, e.g. "4" or "2A". */
  n: string;
  text: Inline[] | string;
  /**
   * End punctuation as printed: ";", ".", "(;/.)", ":" or "" (none); "(;/.) [or]"
   * (3456) is ";" before another element, "; or" before the last, "." last.
   * Jury mode computes the actual punctuation; tests check it is one the
   * printed form allows.
   */
  end: string;
  /**
   * The conjunction paragraph printed before this element, as printed:
   * "AND", "[AND]", "OR", "[OR]". For an optional element it is printed inside
   * the element's brackets.
   */
  and?: string;
  /**
   * For an optional element: the conjunction is printed as its own bracketed
   * line before the element's brackets (`[AND]` then `[3. …]`) rather than
   * inside them (`[AND` … `3. …]`). Rendering is the same.
   */
  andOutside?: true;
  /**
   * Erratum id: the conjunction's bracket never closes ("[AND" / "6. …"
   * read as "[AND]" / "6. …", 1144). Source prints the conjunction without
   * its "]".
   */
  andUnclosed?: string;
  /**
   * How the printed number relates to the brackets (default: inside the
   * element's brackets, "[4. …]"):
   * - "outside": before them, "1. [That goes beyond …;]" (optional element)
   * - "bracketed": in brackets of its own, "[1.] [The defendant …]" or "[1.] The defendant …"
   * - "with-and": inside the conjunction's bracket, "[AND" / "2.] Whose …"
   * The number is always shown in jury text (rendering rule 11).
   */
  label?: "outside" | "bracketed" | "with-and";
  /**
   * Several consecutive optional elements inside one printed bracket
   * ("[3. …" / "4. …" / "5. …]"): "start" prints only the "[", "end" only the
   * "]", "middle" neither. All share the same `if`.
   */
  span?: "start" | "middle" | "end";
  /**
   * Alternatives that finish the element's sentence, each printed as its own
   * bracketed paragraph after a note ("3. The defendant accomplished the
   * intercourse by" / "<Alternative 3A—force or fear>" / "[force, violence, …]").
   * `alt` names a choice question; jury text joins the chosen alternative onto
   * the element's sentence.
   */
  continuation?: { alt: string; options: { note?: string; text: Inline[] | string }[] };
  /**
   * The element's body is a set of alternative paragraphs (1124: "3. [A(;/.)]"
   * / "[OR]" / "[B.]"). The printed number goes with the first selected one
   * (rule 11); `text` is then empty.
   */
  paras?: Omit<AltParagraphsBlock, never>;
  /** Erratum id: the official text prints a stray "[" before this element's number. */
  strayOpen?: string;
  /**
   * Erratum id: with `label: with-and`, the bracket closing the conjunction is
   * printed after a space, "2. ][…" rather than "2.] […" (2441).
   */
  strayClose?: string;
  /**
   * A drafter note printed after the conjunction line and before the element
   * ("[AND]", "<Give element 5 when …>", "[5. …]"). Never rendered.
   */
  note?: string;
  /** Element is optional; source wraps conjunction + element in brackets. */
  if?: Condition;
}

// ---------------------------------------------------------------------------
// Conditions: a small expression language.
//
//   felony              boolean question is true
//   !felony             negation
//   victim=firefighter  choice question equals option id
//   defenses~self       multi question includes option id
//   terms>1             multi question has more than N options selected
//   a & b, a | b, ( )   conjunction, disjunction, grouping
//   @multiple_defendants  built-in flag (always false in v1: single defendant)
//   @repeat             built-in flag, always false: guards a printed "<Repeat for
//                       each …>" placeholder line; the copies come from a
//                       `repeat` node (ADR 0008)
//   @copy               built-in flag, always true: the bracket around a printed
//                       copy of repeatable content (3517's three "[______ is a
//                       lesser crime of ______ …]" paragraphs)
//   priors>1            a count question's answer is more than N
export type Condition = string;

// ---------------------------------------------------------------------------
// Questions and people

export interface QuestionOption {
  id: string;
  label: string;
}

export interface QuestionBase {
  id: string;
  prompt?: string;
  /** Ids of notes (or verbatim note text) shown next to the question. */
  help?: string;
  /**
   * A question of the same type with the same option ids whose answer is
   * suggested for this one, for the user to confirm or change (1808 repeats
   * a list the attorney wants asked separately).
   */
  suggestFrom?: string;
  /**
   * Asked once for each copy of repeatable content: names the "count"
   * question of the `repeat` node it is used in (ADR 0008).
   */
  each?: string;
  /**
   * Suggested from how many copies of repeatable content there are: `then`
   * when `when` holds, else `else` (2125: "(the/each) alleged conviction",
   * "each" when priors>1). `when` may test any questions (2980: "[either]"
   * when both intents are picked; 333: "expert[s]" from "(A witness/
   * Witnesses)"), and nothing is suggested until they are answered
   * (QUESTIONS Q12).
   */
  suggest?: { when: Condition; then: boolean | string; else: boolean | string };
}

/** How many copies of repeatable content to give (ADR 0008). */
export interface CountQuestion extends QuestionBase {
  type: "count";
  /** Fewest copies (1851 requires two prior convictions; 3517 allows none). */
  min: number;
  max?: number;
}

export interface BooleanQuestion extends QuestionBase {
  type: "boolean";
}

export interface ChoiceQuestion extends QuestionBase {
  type: "choice";
  options: QuestionOption[];
  /**
   * For an `(a/an)` choice: the field whose value follows the article, or
   * the choice or multi question whose chosen words follow it (863: "(a/an)
   * (passenger/operator/…)"). The engine suggests "a" or "an" from it; the
   * user can override.
   */
  articleFor?: string;
}

export interface MultiQuestion extends QuestionBase {
  type: "multi";
  options: QuestionOption[];
}

export type Question = BooleanQuestion | ChoiceQuestion | MultiQuestion | CountQuestion;

export interface PersonRole {
  label: string;
  /** Fields the template uses for this person. */
  uses?: ("name" | "title" | "agency")[];
}

export interface Related {
  id: string;
  /**
   * - reference: the text or Bench Notes point to the instruction (2652 → 2670)
   * - definition: this instruction relies on it to define `terms` (2110 → 2241)
   * - lesser_included: it covers an offense listed in this instruction's
   *   LESSER INCLUDED OFFENSES Bench Notes (`bench_note`, verbatim)
   */
  kind?: "reference" | "definition" | "lesser_included";
  reason?: string;
  terms?: string[];
  bench_note?: string;
}

/**
 * A suspected typo or misprint in the official text, recorded and shown to the
 * user, never corrected (attorney review, 2026-11-22).
 */
export interface Erratum {
  id: string;
  kind: "spacing" | "punctuation" | "wording" | "structure" | "title" | "other";
  /** What CALCRIM prints and what it probably meant. */
  note: string;
  /** Where it was confirmed, e.g. "calcrim-2026 p. 1925". */
  evidence?: string;
  /** proposed: flagged by tooling; confirmed: a maintainer checked the PDF. */
  status: "proposed" | "confirmed";
  /**
   * "internal": a misprint in markup that never reaches jury text (a stray or
   * missing bracket, a misprinted hint). Kept for the round trip and for
   * maintainers; never shown to users (attorney review, 2026-11-30).
   */
  audience?: "internal";
}

export interface TemplateSource {
  /** Extracted record this template was encoded from. */
  file: string;
  release: string;
  revision_line: string;
  /** SHA-256 of the normalized body (paragraphs joined by "\n"). */
  body_sha256: string;
}

export interface Template {
  schema: number;
  id: string;
  title: string;
  source: TemplateSource;
  review: "machine-checked" | "reviewed";
  people?: Record<string, PersonRole>;
  questions?: Question[];
  related?: Related[];
  errata?: Erratum[];
  body: Block[];
}

// ---------------------------------------------------------------------------
// Render input

export type Pronouns = "he" | "she" | "they";

export interface Person {
  name?: string;
  title?: string;
  agency?: string;
  pronouns?: Pronouns;
}

/** A count question's answer is a number. */
export type Answer = boolean | string | string[] | number;

export interface RenderInput {
  answers: Record<string, Answer>;
  /** People bound to the template's roles; "defendant" is always available. */
  people: Record<string, Person>;
  /** Count number for `count` fields. */
  count?: string;
  /** Free-text fields (`text.<id>`). */
  text?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Render output

export interface Origin {
  /** Question id that produced this text, if any. */
  question?: string;
  /** Field binding that produced this text, if any. */
  field?: string;
  /** Person role for pronoun/agreement text. */
  person?: string;
  /** Erratum anchored here (internal marker; collected into `errata`). */
  erratum?: string;
  /** The anchored erratum's list-position condition (internal marker). */
  erratumWhen?: "last" | "not-last";
  /** Optional text was left out here (internal marker; never output). */
  gap?: true;
}

export interface Run {
  text: string;
  em?: true;
  origin?: Origin;
}

export interface RenderedBlock {
  kind: "p" | "bullet" | "element" | "conj";
  /** Element number in the rendered list (jury numbering). */
  number?: number;
  /** Element label when it differs from the number, e.g. "1A" or "1Bi". */
  label?: string;
  /** Nesting depth (0 for body paragraphs, 1 for elements). */
  depth: number;
  runs: Run[];
  /** Errata anchored in this block, for display beside it. */
  errata?: string[];
  /** Keep the printed letter case (items that continue a sentence). */
  keepCase?: true;
}

export interface Rendered {
  id: string;
  title: string;
  blocks: RenderedBlock[];
  /** Fields that were needed but empty (rendered as a blank). */
  missingFields: string[];
  /** Questions that were needed but unanswered (rendered as source markup). */
  unanswered: string[];
  /** Errata that apply to the rendered text (plus title errata), in template order. */
  errata: string[];
}
