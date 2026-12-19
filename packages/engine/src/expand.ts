/**
 * Repeatable content (ADR 0008): expand each `repeat` node into the number of
 * copies the user asked for, giving every copy its own answers and fields.
 *
 * The result is an ordinary template with no `repeat` nodes, so rendering
 * (numbering, conjunctions, end punctuation) works on it unchanged. Copy k
 * uses printed copy k; copies past the printed ones reuse the last printed
 * copy. In copy k, a question marked `each: <repeat>` becomes `<id>#<k>` and a
 * field `text.<id>` becomes `text.<id>#<k>`.
 */

import { parseCondition, type Expr } from "./condition.ts";
import type {
  AltParagraphsBlock,
  Answer,
  Block,
  CountQuestion,
  Element,
  ElementItem,
  Inline,
  InlineNode,
  Question,
  Template,
} from "./types.ts";
import { toInlines } from "./walk.ts";

export interface Expansion {
  template: Template;
  /** Count questions consulted (all of them: each governs a repeat). */
  consulted: string[];
  /** Count questions with no answer (their minimum is used). */
  unanswered: string[];
}

/** The key under which copy k stores a per-copy answer or field. */
export function copyKey(id: string, k: number): string {
  return `${id}#${k}`;
}

export function hasRepeats(t: Template): boolean {
  return (t.questions ?? []).some((q) => q.type === "count");
}

/** How many copies a count question gives under these answers. */
export function copyCount(q: CountQuestion, answers: Record<string, Answer>): number {
  const a = answers[q.id];
  const n = typeof a === "number" && Number.isInteger(a) ? a : q.min;
  return Math.max(q.min, q.max === undefined ? n : Math.min(q.max, n));
}

export function expandRepeats(t: Template, answers: Record<string, Answer>): Expansion {
  const counts = new Map<string, CountQuestion>();
  for (const q of t.questions ?? []) if (q.type === "count") counts.set(q.id, q);
  if (counts.size === 0) return { template: t, consulted: [], unanswered: [] };
  const n = new Map([...counts].map(([id, q]) => [id, copyCount(q, answers)]));
  const each = new Map<string, string>();
  for (const q of t.questions ?? []) if (q.each !== undefined) each.set(q.id, q.each);

  const questions: Question[] = [];
  for (const q of t.questions ?? []) {
    if (q.each === undefined) {
      questions.push(q);
      continue;
    }
    for (let k = 1; k <= (n.get(q.each) ?? 0); k++) {
      const c = { ...q, id: copyKey(q.id, k) } as Question;
      delete c.each;
      if (c.suggestFrom !== undefined && each.has(c.suggestFrom))
        c.suggestFrom = copyKey(c.suggestFrom, k);
      questions.push(c);
    }
  }

  const copies = <T>(r: { repeat: string; copies: T[] }): { copy: T; k: number }[] => {
    const out: { copy: T; k: number }[] = [];
    for (let k = 1; k <= (n.get(r.repeat) ?? 0); k++)
      out.push({ copy: r.copies[Math.min(k, r.copies.length) - 1]!, k });
    return out;
  };

  const inlines = (xs: Inline[] | string): Inline[] | string =>
    typeof xs === "string" ? xs : xs.flatMap(inline);
  const inline = (x: Inline): Inline[] => {
    if (typeof x === "string") return [x];
    if ("repeat" in x)
      return copies(x).flatMap(({ copy, k }, i) => [
        ...(i > 0 ? [x.between ?? " "] : []),
        ...toInlines(renameCopy(copy, k, each)),
      ]);
    if ("em" in x) return [{ ...x, em: inlines(x.em) }];
    if ("opt" in x) return [{ ...x, opt: inlines(x.opt) }];
    if ("options" in x) return [{ ...x, options: x.options.map(inlines) } as InlineNode];
    return [x];
  };
  const blocks = (bs: Block[]): Block[] => bs.flatMap(block);
  const block = (b: Block): Block[] => {
    if (typeof b === "string") return [b];
    if (Array.isArray(b)) return [inlines(b) as Inline[]];
    if ("repeat" in b) return copies(b).flatMap(({ copy, k }) => block(renameCopy(copy, k, each)));
    if ("p" in b) return [{ ...b, p: inlines(b.p) }];
    if ("bullet" in b) return [{ ...b, bullet: inlines(b.bullet) }];
    if ("opt" in b) return [{ ...b, opt: blocks(b.opt) }];
    if ("alts" in b) return [altParas(b)];
    if ("elements" in b) return [{ ...b, elements: b.elements.flatMap(item) }];
    return [b];
  };
  const altParas = <A extends AltParagraphsBlock>(b: A): A => ({
    ...b,
    options: b.options.map((o) => ({ ...o, text: inlines(o.text) })),
  });
  const element = (e: Element): Element => {
    const out: Element = { ...e, text: inlines(e.text) };
    if (e.continuation)
      out.continuation = {
        ...e.continuation,
        options: e.continuation.options.map((o) => ({ ...o, text: inlines(o.text) })),
      };
    if (e.paras) out.paras = altParas(e.paras);
    return out;
  };
  const item = (it: ElementItem): ElementItem[] => {
    if ("repeat" in it)
      return copies(it).map(({ copy, k }) => {
        const e = element(renameCopy(copy, k, each));
        // A copy past the printed ones takes the next number and the
        // placeholder's conjunction.
        if (k > it.copies.length) {
          if (/^\d+$/.test(e.n)) e.n = String(k);
          if (e.and === undefined && it.and !== undefined) e.and = it.and;
        }
        return e;
      });
    if ("alt" in it)
      return [
        { ...it, options: it.options.map((o) => ({ ...o, elements: o.elements.map(element) })) },
      ];
    if ("text" in it) return [element(it)];
    return [it];
  };

  return {
    template: { ...t, questions, body: blocks(t.body) },
    consulted: [...counts.keys()],
    unanswered: [...counts.keys()].filter((id) => typeof answers[id] !== "number"),
  };
}

/** Keys whose string value names a question. */
const QUESTION_KEYS = new Set(["choice", "any", "punct", "alts", "alt"]);
/** Keys whose value is a condition (or, for `when`, possibly a list of them). */
const CONDITION_KEYS = new Set(["if", "when", "onlyIf", "pluralIf"]);

/** A deep copy of one printed copy with its per-copy questions and fields renamed. */
export function renameCopy<T>(node: T, k: number, each: Map<string, string>): T {
  const walk = (x: unknown, key?: string): unknown => {
    if (typeof x === "string") {
      if (key === "field" && x.startsWith("text.")) return copyKey(x, k);
      if (key !== undefined && QUESTION_KEYS.has(key) && each.has(x)) return copyKey(x, k);
      if (key !== undefined && CONDITION_KEYS.has(key)) return renameCondition(x, k, each);
      return x;
    }
    if (Array.isArray(x)) {
      if (key === "when")
        return x.map((c) => (typeof c === "string" ? renameCondition(c, k, each) : walk(c)));
      if (key === "governs")
        return x.map((g) => (typeof g === "string" && each.has(g) ? copyKey(g, k) : g));
      return x.map((v) => walk(v));
    }
    if (typeof x === "object" && x !== null) {
      const out: Record<string, unknown> = {};
      for (const [kk, v] of Object.entries(x)) {
        if (kk === "link" && typeof v === "object" && v !== null) {
          const l = v as { q: string; map: string[] };
          out[kk] = { ...l, q: each.has(l.q) ? copyKey(l.q, k) : l.q };
        } else out[kk] = walk(v, kk);
      }
      return out;
    }
    return x;
  };
  return walk(node) as T;
}

function renameCondition(src: string, k: number, each: Map<string, string>): string {
  return formatCondition(parseCondition(src), (q) => (each.has(q) ? copyKey(q, k) : q));
}

function formatCondition(e: Expr, name: (q: string) => string): string {
  switch (e.op) {
    case "or":
    case "and":
      return `(${e.args.map((a) => formatCondition(a, name)).join(e.op === "or" ? " | " : " & ")})`;
    case "not":
      return `!${formatCondition(e.arg, name)}`;
    case "is":
      return name(e.q);
    case "eq":
      return `${name(e.q)}=${e.v}`;
    case "has":
      return `${name(e.q)}~${e.v}`;
    case "count":
      return `${name(e.q)}>${e.n}`;
    case "flag":
      return `@${e.name}`;
  }
}
