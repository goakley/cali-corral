/**
 * Jury and annotated rendering.
 *
 * Jury mode produces final text with no markup. Annotated mode is the same
 * text with each run tagged with the question, field or person it came from,
 * for the preview. Both are deterministic functions of (template, input).
 */

import { conditionRefs, evalCondition, type EvalContext } from "./condition.ts";
import { expandRepeats } from "./expand.ts";
import { pronounText } from "./pronouns.ts";
import { renderInlineSource } from "./source.ts";
import { BLANK, cleanJuryText } from "./text.ts";
import type {
  AltParagraphsBlock,
  AnyNode,
  Block,
  ChoiceNode,
  Element,
  ElementGroup,
  ElementItem,
  ElementsBlock,
  Inline,
  InlineNode,
  Origin,
  Person,
  Question,
  RenderInput,
  Rendered,
  RenderedBlock,
  Run,
  SepNode,
  Template,
} from "./types.ts";
import { isElement, isGroup, toInlines } from "./walk.ts";

export type Mode = "jury" | "annotated";

/**
 * Built-in flags. v1 supports a single defendant. `repeat` (always false)
 * guards a printed "<Repeat for each …>" placeholder line (1851's element 3):
 * the copies themselves come from a `repeat` node (ADR 0008). `copy` (always
 * true) is the bracket around a printed copy of repeatable content (3517).
 */
export const DEFAULT_FLAGS: Record<string, boolean> = {
  multiple_defendants: false,
  repeat: false,
  copy: true,
};

interface Ctx {
  t: Template;
  input: RenderInput;
  questions: Map<string, Question>;
  ev: EvalContext;
  missing: Set<string>;
  unanswered: Set<string>;
  consulted: Set<string>;
  /** Errata of unbalanced markup that was included in the output. */
  structural: Set<string>;
  /** Last number given by each list style (for `continues`). */
  lastNumber: Record<string, number>;
  /**
   * Style key of a following list that continues the numbering and has items
   * included (2045), or false.
   */
  continued: string | false;
}

interface SepState {
  rank: number; // rank of this option among the selected ones
  count: number; // number of selected options
  hasCommaSeps: boolean;
}

export interface RenderResult extends Rendered {
  /** Every question consulted while rendering (i.e. currently relevant). */
  relevant: string[];
}

export function render(t: Template, input: RenderInput, mode: Mode = "jury"): RenderResult {
  // Repeatable content becomes as many copies as asked for (ADR 0008).
  const x = expandRepeats(t, input.answers);
  t = x.template;
  const ctx: Ctx = {
    t,
    input,
    questions: new Map((t.questions ?? []).map((q) => [q.id, q])),
    ev: { answers: input.answers, flags: DEFAULT_FLAGS },
    missing: new Set(),
    unanswered: new Set(),
    consulted: new Set(),
    structural: new Set(),
    lastNumber: {},
    continued: false,
  };
  for (const q of x.consulted) ctx.consulted.add(q);
  for (const q of x.unanswered) ctx.unanswered.add(q);
  const out: RenderedBlock[] = [];
  t.body.forEach((b, i) => {
    ctx.continued = continuedAfter(t.body, i, ctx);
    renderBlock(b, ctx, out);
    ctx.continued = false;
  });
  const blocks = out
    .map((b) => finishBlock(b, mode))
    .filter((b) => b.kind === "conj" || hasVisibleText(b));
  // Internal errata (markup misprints that never reach jury text) are never shown.
  const internal = new Set(
    (t.errata ?? []).filter((e) => e.audience === "internal").map((e) => e.id),
  );
  for (const b of blocks) {
    if (!b.errata) continue;
    const shown = b.errata.filter((id) => !internal.has(id));
    if (shown.length) b.errata = shown;
    else delete b.errata;
  }
  const seen = new Set([...ctx.structural, ...blocks.flatMap((b) => b.errata ?? [])]);
  const errata = (t.errata ?? [])
    .filter((e) => !internal.has(e.id) && (e.kind === "title" || seen.has(e.id)))
    .map((e) => e.id);
  return {
    id: t.id,
    title: t.title,
    blocks,
    missingFields: [...ctx.missing],
    unanswered: [...ctx.unanswered],
    relevant: [...ctx.consulted],
    errata,
  };
}

/**
 * Whether a continuing list with included items follows body[i] within the
 * same run of lists (2140: "(c) …:" / bullets / "(d) …", the bullets don't
 * end the elements when (d) or (e) is given). Notes and lowercase paragraphs
 * that finish an element (2765) may come between.
 */
function continuedAfter(body: Block[], i: number, ctx: Ctx): string | false {
  if (!endsWithList(body[i])) return false;
  for (let k = i + 1; k < body.length; k++) {
    const b = body[k];
    if (typeof b === "object" && !Array.isArray(b) && "note" in b) continue;
    // A lowercase paragraph finishes the element before it (2765: "2. …:" /
    // "<(a)(1)> [took …;]" / "[AND 3. …]"), so the list may still continue.
    if (typeof b === "object" && !Array.isArray(b) && "p" in b && b.keepCase) continue;
    const list = continuingList(b, ctx);
    if (list === false) return false;
    if (list !== undefined) return list;
  }
  return false;
}

/**
 * The list a block continues, if it is (or is a given optional block that
 * starts with) a continuing list with items given: false when the block is not
 * a list at all, undefined when it is a list that adds nothing here. An
 * optional block counts when the bracket opens on the list (2748: "[4A. …").
 */
function continuingList(b: Block | undefined, ctx: Ctx): string | false | undefined {
  if (typeof b === "object" && !Array.isArray(b) && "opt" in b && isElementsBlock(b.opt[0])) {
    if (!b.opt[0].continues) return false;
    if (!cond(b.if, ctx)) return undefined;
    return continuingList(b.opt[0], ctx);
  }
  if (!isElementsBlock(b)) return false;
  if (b.continues && includedItems(b.elements, ctx) > 0)
    return `${b.style ?? "number"}${b.prefix ?? ""}`;
  return undefined;
}

/** The block is a list, or an optional block ending with one (450). */
function endsWithList(b: Block | undefined): boolean {
  if (isElementsBlock(b)) return true;
  return typeof b === "object" && !Array.isArray(b) && "opt" in b && endsWithList(b.opt.at(-1));
}

function isElementsBlock(b: Block | undefined): b is ElementsBlock {
  return typeof b === "object" && !Array.isArray(b) && "elements" in b;
}

function includedItems(items: ElementItem[], ctx: Ctx): number {
  return includedPositions(
    items,
    (e) => e.if === undefined || cond(e.if, ctx),
    (g) => (groupGiven(g, ctx) ? groupSelection(g, ctx) : []),
  ).length;
}

/** A group is given unless its `if` or `when` condition is false. */
function groupGiven(g: ElementGroup, ctx: Ctx): boolean {
  return (g.if === undefined || cond(g.if, ctx)) && (g.when === undefined || cond(g.when, ctx));
}

function hasVisibleText(b: RenderedBlock): boolean {
  return b.runs.some((r) => /[\p{L}\p{N}]/u.test(r.text));
}

/**
 * Official paragraphs and elements always begin with a capital letter. When a
 * lowercase alternative ends up first ("(Self-defense/[or] defense of
 * another)" with only the second chosen, or a field value), capitalize its
 * first letter. Only letter case changes, never wording.
 */
function capitalizeFirst(parts: string[]): string[] {
  // A leading list label such as "(a) " is a label, not a word: leave it.
  const label = /^\s*\([0-9a-z]{1,3}\)\s/.exec(parts.join(""));
  if (label) {
    let skip = label[0].length;
    const rest = parts.map((s) => {
      const cut = Math.min(skip, s.length);
      skip -= cut;
      return s.slice(cut);
    });
    const done = capitalizeFirst(rest);
    let left = label[0].length;
    parts.forEach((s, i) => {
      const cut = Math.min(left, s.length);
      left -= cut;
      parts[i] = s.slice(0, cut) + done[i]!;
    });
    return parts;
  }
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i]!;
    const m = /\p{L}/u.exec(s);
    if (m) {
      parts[i] = s.slice(0, m.index) + s[m.index]!.toUpperCase() + s.slice(m.index + 1);
      return parts;
    }
    if (/[\p{N}]/u.test(s)) return parts; // starts with a number: leave as is
  }
  return parts;
}

/** Marks where optional text was left out (internal; never output). */
const GAP: Run = { text: "", origin: { gap: true } };

/**
 * A comma printed both before and after optional text that was left out
 * ("of ______), [or to find … true], that person") would double up. Drop the
 * second comma, but only when omitted text lay between the two (rendering
 * rule 10; a comma pair CALCRIM prints itself is kept).
 */
function collapseGapCommas(runs: Run[]): Run[] {
  const out: Run[] = [];
  let sawGap = false;
  let lastVisible = "";
  for (const r of runs) {
    if (r.origin?.gap) {
      sawGap = true;
      continue;
    }
    let text = r.text;
    if (sawGap && lastVisible === "," && /^\s*,/.test(text)) text = text.replace(/^(\s*),/, "$1");
    if (/\S/.test(text)) {
      lastVisible = text.trimEnd().slice(-1);
      sawGap = false;
    }
    out.push(text === r.text ? r : { ...r, text });
  }
  return out;
}

function finishBlock(b: RenderedBlock, mode: Mode): RenderedBlock {
  b = { ...b, runs: collapseGapCommas(b.runs) };
  const anchored = [
    ...new Set(b.runs.flatMap((r) => (r.origin?.erratum ? [r.origin.erratum] : []))),
  ];
  const cleaned = cleanJuryText(b.runs.map((r) => r.text));
  if (b.kind !== "conj" && !b.keepCase) capitalizeFirst(cleaned);
  const runs: Run[] = [];
  b.runs.forEach((r, i) => {
    const text = cleaned[i]!;
    if (text === "" || r.origin?.erratum) return;
    const run: Run = { text };
    if (r.em) run.em = true;
    if (mode === "annotated" && r.origin) run.origin = r.origin;
    const prev = runs[runs.length - 1];
    if (prev && !!prev.em === !!run.em && sameOrigin(prev.origin, run.origin)) {
      prev.text += run.text;
    } else {
      runs.push(run);
    }
  });
  const done: RenderedBlock = { ...b, runs };
  if (anchored.length) done.errata = anchored;
  else delete done.errata;
  return done;
}

/** Record an included node whose official markup is unbalanced. */
/** Drop erratum anchors whose list-position condition doesn't hold. */
function byPosition(runs: Run[], last: boolean): Run[] {
  return runs.filter((r) => {
    const w = r.origin?.erratumWhen;
    return w === undefined || (w === "last") === last;
  });
}

function noteUnbalanced(u: { unclosed?: string; unopened?: string }, ctx: Ctx): void {
  if (u.unclosed) ctx.structural.add(u.unclosed);
  if (u.unopened) ctx.structural.add(u.unopened);
}

function sameOrigin(a: Origin | undefined, b: Origin | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// ---------------------------------------------------------------------------
// Conditions

function cond(src: string, ctx: Ctx): boolean {
  for (const r of conditionRefs(src)) {
    ctx.consulted.add(r.q);
    if (ctx.input.answers[r.q] === undefined) ctx.unanswered.add(r.q);
  }
  return evalCondition(src, ctx.ev);
}

function firstQuestion(src: string): string | undefined {
  return conditionRefs(src)[0]?.q;
}

// ---------------------------------------------------------------------------
// Blocks

function renderBlock(b: Block, ctx: Ctx, out: RenderedBlock[]): void {
  if (typeof b === "string" || Array.isArray(b)) {
    out.push({ kind: "p", depth: 0, runs: inlines(b, ctx, undefined, undefined) });
    return;
  }
  if ("p" in b) {
    const blk: RenderedBlock = {
      kind: "p",
      depth: 0,
      runs: inlines(b.p, ctx, undefined, undefined),
    };
    if (b.keepCase) blk.keepCase = true;
    out.push(blk);
    return;
  }
  if ("bullet" in b) {
    out.push({ kind: "bullet", depth: 1, runs: inlines(b.bullet, ctx, undefined, undefined) });
    return;
  }
  if ("note" in b) return;
  if ("opt" in b) {
    if (cond(b.if, ctx)) {
      noteUnbalanced(b, ctx);
      // Only the optional block's last list can be followed by a continuation.
      const cont = ctx.continued;
      const into: RenderedBlock[] = b.joined ? [] : out;
      b.opt.forEach((x, k) => {
        ctx.continued = k === b.opt.length - 1 ? cont : false;
        renderBlock(x, ctx, into);
      });
      ctx.continued = cont;
      if (b.joined) {
        // The first paragraph continues the paragraph before it.
        const prev = out.at(-1);
        const [first, ...rest] = into;
        if (prev?.kind === "p" && first?.kind === "p") {
          prev.runs.push({ text: " " }, ...first.runs);
          out.push(...rest);
        } else out.push(...into);
      }
    }
    return;
  }
  if ("alts" in b) {
    out.push(...altParagraphRuns(b, ctx, undefined, true));
    return;
  }
  if ("elements" in b) {
    renderElements(
      b.elements,
      b.conj ?? "AND",
      b.style ?? "number",
      b.plain === true,
      ctx,
      out,
      b.prefix,
      b.continues === true,
      b.keepCase === true,
    );
    return;
  }
  if ("repeat" in b) throw new Error("repeat blocks are expanded before rendering");
  const never: never = b;
  throw new Error(`unknown block ${JSON.stringify(never)}`);
}

/** End punctuation forms the engine computes (others are kept as printed). */
const COMPUTED_ENDS = new Set([";", ".", "(;/.)", "(./;)"]);

export function computeEnd(printed: string, isLast: boolean): string {
  // "(;/)" (948) offers ";" or nothing: nothing when last, as printed.
  if (printed === "(;/)") return isLast ? "" : ";";
  // "(;/,)" (1700): ";" before another element, "," when last, as printed.
  if (printed === "(;/,)") return isLast ? "," : ";";
  return COMPUTED_ENDS.has(printed) ? (isLast ? "." : ";") : printed;
}

type Position =
  { kind: "element"; e: Element } | { kind: "group"; g: ElementGroup; selected: number[] };

/** Which alternatives of a group are selected (in template order). */
function groupSelection(g: ElementGroup, ctx: Ctx): number[] {
  ctx.consulted.add(g.alt);
  const qd = ctx.questions.get(g.alt);
  const ans = ctx.input.answers[g.alt];
  let sel: number[] = [];
  if (qd?.type === "choice" && typeof ans === "string") {
    sel = [qd.options.findIndex((o) => o.id === ans)].filter((i) => i >= 0);
  } else if (qd?.type === "multi" && Array.isArray(ans)) {
    sel = qd.options.map((o, i) => (ans.includes(o.id) ? i : -1)).filter((i) => i >= 0);
  }
  if (sel.length === 0) ctx.unanswered.add(g.alt);
  return sel;
}

/** The positions of an element list that are included under the answers. */
export function includedPositions(
  items: ElementItem[],
  includeElement: (e: Element) => boolean,
  selectGroup: (g: ElementGroup) => number[],
): Position[] {
  const out: Position[] = [];
  for (const it of items) {
    if (isElement(it)) {
      if (includeElement(it)) out.push({ kind: "element", e: it });
    } else if (isGroup(it)) {
      const selected = selectGroup(it);
      if (selected.length) out.push({ kind: "group", g: it, selected });
    }
  }
  return out;
}

const unbracket = (s: string): string => s.replace(/^\[|\]$/g, "");

function renderElements(
  items: ElementItem[],
  conj: string,
  style: "number" | "alpha" | "upper" | "paren" | "bullet",
  plain: boolean,
  ctx: Ctx,
  out: RenderedBlock[],
  prefix?: string,
  continues = false,
  keepCase = false,
): void {
  const depth = prefix !== undefined || style === "bullet" ? 3 : style === "number" ? 1 : 2;
  // A list that ends just before a continuing list doesn't end the elements;
  // when the continuation is this same list resumed, its last item here is
  // not the list's last either (conjunctions). A nested sub-list keeps its own.
  const key = `${style}${prefix ?? ""}`;
  const more = ctx.continued !== false;
  const resumed = ctx.continued === key;
  const positions = includedPositions(
    items,
    (e) => e.if === undefined || cond(e.if, ctx),
    (g) => (groupGiven(g, ctx) ? groupSelection(g, ctx) : []),
  );
  // A continuing list picks up the numbering, and counts the items before it.
  let n = continues ? (ctx.lastNumber[key] ?? 0) : 0;
  const before = continues ? 1 : 0;
  const push = (
    e: Element,
    number: number,
    last: boolean,
    label?: string,
    penult = false,
  ): void => {
    noteUnbalanced(e, ctx);
    if (e.andUnclosed) ctx.structural.add(e.andUnclosed);
    // A lead-in finished by alternative paragraphs (3218: "1. In the
    // commission of the crime, the defendant" / "[sold … property for value;]"
    // [OR] "[acted together with another person …;]").
    if (e.paras && toInlines(e.text).some((x) => x !== "")) {
      const lead = byPosition(inlines(e.text, ctx, undefined, undefined), false);
      if (e.end) lead.push({ text: e.end });
      const blk: RenderedBlock = { kind: "element", depth, number, runs: lead };
      if (label !== undefined) blk.label = label;
      out.push(blk, ...altParagraphRuns(e.paras, ctx, undefined, last));
      return;
    }
    if (e.paras) {
      out.push(
        ...altParagraphRuns(
          e.paras,
          ctx,
          { number, depth, ...(label !== undefined ? { label } : {}) },
          last,
        ),
      );
      return;
    }
    const runs = byPosition(inlines(e.text, ctx, undefined, undefined), last);
    if (e.continuation) {
      const c = e.continuation;
      ctx.consulted.add(c.alt);
      const qd = ctx.questions.get(c.alt);
      const ans = ctx.input.answers[c.alt];
      const idx =
        qd?.type === "choice" && typeof ans === "string"
          ? qd.options.findIndex((o) => o.id === ans)
          : -1;
      if (idx < 0 || idx >= c.options.length) ctx.unanswered.add(c.alt);
      else
        runs.push(
          { text: " " },
          ...inlines(c.options[idx]!.text, ctx, { question: c.alt }, undefined),
        );
    }
    // "(;/.) [or]" (3456, 3457): ";" before another, "; or" before the last.
    const end = plain
      ? e.end
      : e.end === "(;/.) [or]"
        ? last
          ? "."
          : penult
            ? "; or"
            : ";"
        : computeEnd(e.end, last);
    if (end) runs.push({ text: end });
    const b: RenderedBlock = { kind: "element", depth, number, runs };
    const l =
      label ??
      (style === "paren"
        ? `(${number})`
        : prefix !== undefined
          ? `${prefix}${number}`
          : style === "alpha" || style === "upper"
            ? letterLabel(style, number, e.n)
            : style === "bullet"
              ? "•"
              : undefined);
    if (l !== undefined) b.label = l;
    if (style === "paren" || keepCase) b.keepCase = true;
    out.push(b);
  };
  positions.forEach((p, idx) => {
    // `i`/`count` place the item among all the list's items (conjunctions);
    // `last` says whether it ends the elements (punctuation).
    const i = idx + before;
    const count = positions.length + before;
    const atEnd = idx === positions.length - 1 && !resumed;
    const last = atEnd && !more;
    if (p.kind === "element") {
      // A plain list keeps a printed conjunction between included items.
      if (plain && i > 0 && p.e.and !== undefined)
        out.push({ kind: "conj", depth, runs: [{ text: unbracket(p.e.and) }] });
      // A conjunction appears only where CALCRIM prints one: a bracketed one
      // ([AND], or AND inside an optional element's brackets) before the last
      // element; an unbracketed one before a required element, always, since
      // it is literal text. It is shown as printed (AND, OR, BUT).
      const pa = p.e.and;
      const literal =
        pa !== undefined && p.e.if === undefined && !pa.startsWith("[") && p.e.label !== "with-and";
      if (!plain && i > 0 && pa !== undefined && (literal || (atEnd && count >= 2)))
        out.push({ kind: "conj", depth, runs: [{ text: unbracket(pa) }] });
      // "(2A/1)" (2623): "2A" after an unlettered element such as 1, else the
      // computed number.
      const pick = /^\((\d+[A-Z])\/\d+\)$/.exec(p.e.n);
      const plainBefore = positions
        .slice(0, idx)
        .some((q) => q.kind === "element" && !/^\(\d+[A-Z]\/\d+\)$/.test(q.e.n));
      const penult = idx === positions.length - 2 && !resumed && !more;
      push(p.e, ++n, last, pick && plainBefore ? pick[1] : undefined, penult);
      return;
    }
    const g = p.g;
    noteUnbalanced(g, ctx);
    for (const oi of p.selected) noteUnbalanced(g.options[oi]!, ctx);
    if (!plain && atEnd && count >= 2 && g.and !== undefined) {
      // "AND [EITHER]" (3102): EITHER only when more than one alternative follows.
      const text =
        g.and === "AND [EITHER]"
          ? p.selected.length > 1
            ? "AND EITHER"
            : "AND"
          : unbracket(g.and);
      out.push({ kind: "conj", depth, runs: [{ text }] });
    }
    // A conjunction printed between the parts of one alternative ("5A. …; AND 5B. …").
    const inner = (e: Element, k: number): void => {
      if (k > 0 && e.and !== undefined)
        out.push({ kind: "conj", depth, runs: [{ text: unbracket(e.and) }] });
    };
    // When the group is last, only its final element ends the list.
    const finalAlt = p.selected[p.selected.length - 1]!;
    const isFinal = (oi: number, k: number): boolean =>
      last && oi === finalAlt && k === g.options[oi]!.elements.length - 1;
    // Unbracketed alternatives given together print nothing between them (2917).
    const together = g.bare === true && g.or === undefined;
    if (g.sequential) {
      // Each alternative takes its own number, keeping its printed letters.
      p.selected.forEach((oi, j) => {
        if (j > 0 && !together)
          out.push({ kind: "conj", depth, runs: [{ text: unbracket(g.or ?? "OR") }] });
        n++;
        g.options[oi]!.elements.forEach((e, k) => {
          inner(e, k);
          push(e, n, isFinal(oi, k), sequentialLabel(style, n, e.n));
        });
      });
      return;
    }
    if (p.selected.length === 1) {
      g.options[finalAlt]!.elements.forEach((e, k) => {
        inner(e, k);
        push(e, ++n, isFinal(finalAlt, k));
      });
      return;
    }
    // Alternatives of one position share its number ("5A. … OR 5B."); an
    // alternative that is a whole numbered set ("1. … 2. … AND 3." OR "1. …",
    // 1820) counts up from it.
    const start = n + 1;
    p.selected.forEach((oi, j) => {
      if (j > 0 && !together)
        out.push({ kind: "conj", depth, runs: [{ text: unbracket(g.or ?? "OR") }] });
      const els = g.options[oi]!.elements;
      const set = els.length > 1 && els.every((e, k) => e.n === String(Number(els[0]!.n) + k));
      els.forEach((e, k) => {
        inner(e, k);
        const m = set ? start + k : start;
        n = Math.max(n, m);
        push(
          e,
          m,
          set ? last && k === els.length - 1 : isFinal(oi, k),
          set
            ? undefined
            : style === "alpha" || style === "upper"
              ? letterLabel(style, m, e.n)
              : `${m}${e.n.replace(/^\d+/, "").replace(/^\[([A-Z])\]$/, "$1")}`,
        );
      });
    });
  });
  ctx.lastNumber[key] = n;
}

/**
 * Label of an element in a sequential group: the computed number with the
 * printed letters kept, "(5A/6A)" → "6A" (540B). Lettered lists keep their
 * printed letters (letterLabel).
 */
function sequentialLabel(style: string, n: number, printed: string): string {
  if (style === "upper" || style === "alpha") return letterLabel(style, n, printed);
  return `${n}${/([A-Z]+)\)?$/.exec(printed)?.[1] ?? ""}`;
}

/**
 * Label of an item in a lettered list. A letter CALCRIM prints is kept as
 * printed, even when items before it are left out: 2044's "B(1)" stays
 * "B(1)" without A (owner, 2026-11-29). Only a label printed as a choice of
 * letters, "(A/B)" or "(A/B/C)" (1804), is worked out from the items given:
 * the nth item given gets the nth letter.
 */
function letterLabel(style: "alpha" | "upper", n: number, printed: string): string {
  const m = /^\([A-Za-z](?:\/[A-Za-z])+\)(.*)$/.exec(printed);
  if (!m) return printed;
  return String.fromCharCode((style === "upper" ? 64 : 96) + n) + m[1];
}

/**
 * The selected alternative paragraphs, the conjunction between them, and
 * computed ends. `last` says whether the final one ends its list.
 */
function altParagraphRuns(
  b: AltParagraphsBlock,
  ctx: Ctx,
  first: { number: number; depth: number; label?: string } | undefined,
  last: boolean,
): RenderedBlock[] {
  ctx.consulted.add(b.alts);
  const qd = ctx.questions.get(b.alts);
  const ans = ctx.input.answers[b.alts];
  const sel =
    qd?.type === "multi" && Array.isArray(ans)
      ? qd.options
          .map((o, i) => (ans.includes(o.id) ? i : -1))
          .filter((i) => i >= 0 && i < b.options.length)
      : [];
  if (!sel.length) ctx.unanswered.add(b.alts);
  const out: RenderedBlock[] = [];
  sel.forEach((i, k) => {
    const o = b.options[i]!;
    const depth = first?.depth ?? 0;
    if (k > 0 && b.or !== undefined)
      out.push({ kind: "conj", depth, runs: [{ text: unbracket(b.or) }] });
    const final = k === sel.length - 1;
    const runs = byPosition(inlines(o.text, ctx, { question: b.alts }, undefined), last && final);
    // Ends with the conjunction built in (2572, 2578).
    const end =
      o.end === "(; [or]/.)"
        ? final
          ? "."
          : k === sel.length - 2
            ? "; or"
            : ";"
        : o.end === "(; or/.)" || o.end === "[; or/.]"
          ? final
            ? "."
            : "; or"
          : computeEnd(o.end, last && final);
    if (end) runs.push({ text: end });
    if (b.bulleted) {
      out.push({ kind: "bullet", depth: 1, runs });
      return;
    }
    if (k === 0 && first) {
      const blk: RenderedBlock = { kind: "element", depth, number: first.number, runs };
      if (first.label !== undefined) blk.label = first.label;
      out.push(blk);
    } else out.push({ kind: "p", depth, runs, ...(b.keepCase ? { keepCase: true as const } : {}) });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Inline

function inlines(
  xs: Inline[] | string,
  ctx: Ctx,
  origin: Origin | undefined,
  sep: SepState | undefined,
): Run[] {
  return toInlines(xs).flatMap((x) => inline(x, ctx, origin, sep));
}

function textRun(text: string, origin: Origin | undefined, em?: boolean): Run {
  const r: Run = { text };
  if (em) r.em = true;
  if (origin) r.origin = origin;
  return r;
}

function inline(n: Inline, ctx: Ctx, origin: Origin | undefined, sep: SepState | undefined): Run[] {
  if (typeof n === "string") return [textRun(n, origin)];
  return node(n, ctx, origin, sep);
}

function node(
  n: InlineNode,
  ctx: Ctx,
  origin: Origin | undefined,
  sep: SepState | undefined,
): Run[] {
  if ("em" in n) return inlines(n.em, ctx, origin, sep).map((r) => ({ ...r, em: true as const }));
  if ("field" in n) {
    const r = field(n.field, ctx);
    return n.possessive ? [r, textRun(n.possessive, r.origin)] : [r];
  }
  if ("opt" in n) {
    if (!cond(n.if, ctx)) return [GAP];
    noteUnbalanced(n, ctx);
    const q = firstQuestion(n.if);
    return inlines(n.opt, ctx, q ? { question: q } : origin, sep);
  }
  if ("any" in n) {
    noteUnbalanced(n, ctx);
    return anyNode(n, ctx);
  }
  if ("options" in n) {
    noteUnbalanced(n, ctx);
    return choice(n, ctx, origin, sep);
  }
  if ("sep" in n) return sepNode(n.sep, sep);
  if ("pronoun" in n) {
    let role = n.pronoun;
    if (n.follows !== undefined) {
      // 601: the pronoun refers to whichever person was picked.
      const q = n.follows.q;
      ctx.consulted.add(q);
      const qd = ctx.questions.get(q);
      const a = ctx.input.answers[q];
      const i = qd?.type === "choice" ? qd.options.findIndex((o) => o.id === a) : -1;
      if (i >= 0) role = n.follows.roles[i] ?? role;
      else ctx.unanswered.add(q);
    }
    if (n.pluralIf !== undefined && cond(n.pluralIf, ctx))
      return [textRun(pronounText(n.forms, "they") ?? n.forms.join("/"), { person: role })];
    return pronoun(role, n.forms, ctx, n.bare === true);
  }
  if ("agree" in n) {
    if (n.pluralIf !== undefined && cond(n.pluralIf, ctx))
      return [textRun(n.pl, { person: n.agree })];
    const p = person(n.agree, ctx)?.pronouns;
    if (p === undefined) {
      ctx.missing.add(`${n.agree}.pronouns`);
      return [textRun(n.alt ? `(${n.sg}/${n.pl})` : n.sg, { person: n.agree })];
    }
    const plural = p === "they" && (n.onlyIf === undefined || cond(n.onlyIf, ctx));
    return [textRun(plural ? n.pl : n.sg, { person: n.agree })];
  }
  if ("note" in n) return [];
  if ("erratum" in n) {
    if (n.if !== undefined && !cond(n.if, ctx)) return [];
    const o: Origin = { erratum: n.erratum };
    if (n.position) o.erratumWhen = n.position;
    return [{ text: "", origin: o }];
  }
  if ("repeat" in n) throw new Error("repeat nodes are expanded before rendering");
  const never: never = n;
  throw new Error(`unknown inline node ${JSON.stringify(never)}`);
}

function person(role: string, ctx: Ctx): Person | undefined {
  return ctx.input.people[role];
}

function field(path: string, ctx: Ctx): Run {
  let value: string | undefined;
  if (path === "count") value = ctx.input.count;
  else if (path.startsWith("text.")) value = ctx.input.text?.[path.slice(5)];
  else {
    const [role, prop] = path.split(".") as [string, "name" | "title" | "agency"];
    value = person(role, ctx)?.[prop];
  }
  if (value === undefined || value.trim() === "") {
    ctx.missing.add(path);
    return textRun(BLANK, { field: path });
  }
  return textRun(value.trim(), { field: path });
}

function pronoun(role: string, forms: string[], ctx: Ctx, bare: boolean): Run[] {
  const p = person(role, ctx)?.pronouns;
  const text = p === undefined ? undefined : pronounText(forms, p);
  if (text === undefined) {
    ctx.missing.add(`${role}.pronouns`);
    return [textRun(bare ? forms.join("/") : `(${forms.join("/")})`, { person: role })];
  }
  return [textRun(text, { person: role })];
}

function choice(
  n: ChoiceNode,
  ctx: Ctx,
  origin: Origin | undefined,
  sep: SepState | undefined,
): Run[] {
  let idx = -1;
  let o: Origin | undefined = origin;
  if (n.link !== undefined) {
    ctx.consulted.add(n.link.q);
    const la = ctx.input.answers[n.link.q];
    const li = typeof la === "string" ? n.link.map.indexOf(la) : -1;
    if (li >= 0) return inlines(n.options[li]!, ctx, { question: n.link.q }, sep);
    if (la === undefined) ctx.unanswered.add(n.link.q);
  }
  if (n.choice !== undefined) {
    const q = n.choice;
    ctx.consulted.add(q);
    o = { question: q };
    const ans = ctx.input.answers[q];
    const qd = ctx.questions.get(q);
    if (qd && qd.type === "choice" && typeof ans === "string") {
      idx = qd.options.findIndex((opt) => opt.id === ans);
    }
    if (idx < 0) ctx.unanswered.add(q);
  } else if (n.when !== undefined) {
    idx = n.when.findIndex((c) => cond(c, ctx));
    // No condition holds: the punctuation belongs to an omitted optional item
    // (e.g. "[or socioeconomic status] (./,)"), so nothing is rendered.
    if (idx < 0) return [];
  }
  if (idx < 0 || idx >= n.options.length) {
    return [textRun(renderInlineSource(n), o)];
  }
  return inlines(n.options[idx]!, ctx, o, sep);
}

const COMMA_SEP = /^\s*[,;]\s*$/;

/**
 * An option's connectors: its own, and those inside its bracketed text (1142's
 * "[or any other article, …]" prints its "or" inside the option's bracket).
 */
function sepNodesOf(o: Inline[] | string): SepNode[] {
  return toInlines(o).flatMap((x) =>
    typeof x !== "object" ? [] : "sep" in x ? [x] : "opt" in x ? sepNodesOf(x.opt) : [],
  );
}

function sepsOf(o: Inline[] | string): string[] {
  return sepNodesOf(o).map((x) => x.sep);
}

/** The separator a "(,/;)" connector's own choice question picks, if it has one. */
function gapPunct(o: Inline[] | string, ctx: Ctx): string | undefined {
  const s = sepNodesOf(o).find((x) => x.sep === "(,/;)" && x.punct !== undefined);
  if (s?.punct === undefined) return undefined;
  ctx.consulted.add(s.punct);
  const pa = ctx.input.answers[s.punct];
  const pq = ctx.questions.get(s.punct);
  const pi =
    pq?.type === "choice" && typeof pa === "string" ? pq.options.findIndex((o) => o.id === pa) : -1;
  if (pi < 0) ctx.unanswered.add(s.punct);
  return pi === 1 ? ";" : ",";
}

/**
 * Pick-one-or-more alternatives with series connectors.
 *
 * CALCRIM's bracketed connectors (`[,]`, `[or]`, `[and]`) are series
 * punctuation for whichever items are kept, not properties of the item they
 * happen to be printed next to (`[and]` is often printed only before the last
 * item). So the engine treats them as describing the series:
 * - the conjunction is an option's own word connector, or else the first word
 *   connector printed anywhere in the node;
 * - with comma connectors, commas follow every selected item but the last when
 *   three or more are selected, and the conjunction precedes the last;
 * - without comma connectors, the conjunction precedes every selected item but
 *   the first ("A or B or C").
 */
function anyNode(n: AnyNode, ctx: Ctx): Run[] {
  const q = n.any;
  ctx.consulted.add(q);
  if (n.slashMissing) ctx.structural.add(n.slashMissing.erratum);
  const origin: Origin = { question: q };
  const qd = ctx.questions.get(q);
  const ans = ctx.input.answers[q];
  if (n.optional && qd?.type === "multi" && Array.isArray(ans) && ans.length === 0) return [];
  if (!qd || qd.type !== "multi" || !Array.isArray(ans) || ans.length === 0) {
    ctx.unanswered.add(q);
    return [textRun(renderInlineSource(n), origin)];
  }
  const selected = qd.options
    .map((opt, i) => (ans.includes(opt.id) ? i : -1))
    .filter((i) => i >= 0 && i < n.options.length);
  const allSeps = n.options.flatMap(sepsOf);
  // "[(,/;)]" connectors: the separator is chosen by the punct question.
  let chosen: string | undefined;
  if (n.punct !== undefined && allSeps.includes("(,/;)")) {
    ctx.consulted.add(n.punct);
    const pa = ctx.input.answers[n.punct];
    const pq = ctx.questions.get(n.punct);
    const pi =
      pq?.type === "choice" && typeof pa === "string"
        ? pq.options.findIndex((o) => o.id === pa)
        : -1;
    if (pi < 0) ctx.unanswered.add(n.punct);
    chosen = pi === 1 ? ";" : ",";
  }
  // "(,/;)" connectors that each name their own question: chosen per gap (1142).
  const perGap = n.options.some((o) => sepNodesOf(o).some((x) => x.punct !== undefined));
  const hasComma = chosen !== undefined || perGap || allSeps.some((x) => COMMA_SEP.test(x));
  const comma = chosen ?? (allSeps.find((x) => COMMA_SEP.test(x)) ?? ",").trim();
  const isWord = (x: SepNode): boolean => !COMMA_SEP.test(x.sep) && x.sep !== "(,/;)";
  const allWords = n.options.flatMap(sepNodesOf).filter(isWord);
  const runs: Run[] = [];
  selected.forEach((i, rank) => {
    const opt = n.options[i]!;
    // Looked up only where printed, so an "(and/or)" question is asked only
    // when two or more items are chosen.
    const word = sepNodesOf(opt).find(isWord) ?? allWords[0];
    const count = selected.length;
    if (rank > 0) {
      runs.push(textRun(" ", origin));
      if (word !== undefined && (!hasComma || rank === count - 1))
        runs.push(textRun(wordOf(word, ctx).trim(), origin, word.italic), textRun(" ", origin));
    }
    runs.push(...inlines(opt, ctx, origin, { rank, count, hasCommaSeps: hasComma }));
    // A gap with its own "(,/;)" question takes its separator whenever
    // another item follows, even with two items ("a book; or a statue", 1142).
    const gap = perGap && rank < count - 1 ? gapPunct(opt, ctx) : undefined;
    if (gap !== undefined) runs.push(textRun(gap, origin));
    else if (hasComma && count >= 3 && rank < count - 1) runs.push(textRun(comma, origin));
  });
  return runs;
}

/**
 * A word connector's text: a "(and/or)" connector with a question takes the
 * conjunction chosen there, and is printed as in the source until answered.
 */
function wordOf(s: SepNode, ctx: Ctx): string {
  if (s.sep !== "(and/or)" || s.punct === undefined) return s.sep;
  ctx.consulted.add(s.punct);
  const pq = ctx.questions.get(s.punct);
  const pa = ctx.input.answers[s.punct];
  const o = pq?.type === "choice" ? pq.options.find((x) => x.id === pa) : undefined;
  if (o === undefined) {
    ctx.unanswered.add(s.punct);
    return s.sep;
  }
  return o.label;
}

/** Connector nodes render nothing themselves; `anyNode` places the series punctuation. */
function sepNode(text: string, s: SepState | undefined): Run[] {
  if (!s) throw new Error(`[${text}] connector outside a pick-one-or-more alternative`);
  return [];
}

// ---------------------------------------------------------------------------
// Plain text

/** Plain-text form of a rendered instruction (for clipboard export and tests). */
export function toPlainText(r: Rendered, opts: { title?: boolean } = {}): string {
  const lines: string[] = [];
  if (opts.title) lines.push(r.title, "");
  for (const b of r.blocks) {
    const text = b.runs.map((x) => x.text).join("");
    if (b.kind === "element")
      lines.push(
        b.label?.startsWith("(") || b.label === "•"
          ? `${b.label} ${text}`
          : `${b.label ?? b.number}. ${text}`,
      );
    else if (b.kind === "bullet") lines.push(`• ${text}`);
    else lines.push(text);
  }
  return lines.join("\n\n");
}
