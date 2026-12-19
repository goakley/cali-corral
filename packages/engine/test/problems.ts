/** Checks on rendered jury text, shared by property tests and maintainer tools. */
import { evalCondition } from "../src/condition.ts";
import { expandRepeats } from "../src/expand.ts";
import {
  computeEnd,
  DEFAULT_FLAGS,
  includedPositions,
  render,
  toPlainText,
  type RenderResult,
} from "../src/render.ts";
import type { Block, Element, ElementItem, RenderInput, Template } from "../src/types.ts";
import { toInlines } from "../src/walk.ts";

/** Slashes CALCRIM prints as literal text, outside any alternative. */
const ALLOWED_SLASH = /\b(and\/or|social\/interpersonal|Protocol\/Internet|TCP\/IP)\b/gi;

/** Problems in one rendered block's text. */
export function textProblems(text: string): string[] {
  const p: string[] = [];
  if (/[[\]<>]/.test(text)) p.push("leftover bracket markup");
  if (text.includes("______")) p.push("unfilled blank");
  if (/\w\/\w/.test(text.replace(ALLOWED_SLASH, ""))) p.push("leftover slash alternative");
  if (/\([^()]*\/[^()]*\)/.test(text.replace(ALLOWED_SLASH, ""))) p.push("leftover choice");
  if (/ {2}/.test(text)) p.push("doubled space");
  if (/^\s|\s$/.test(text)) p.push("leading or trailing space");
  if (/[,;:]\s*(?:[,;:]|\.(?!\d))|\.\s*[,;:]|(?<!\.)\.\.(?!\.)/.test(text))
    p.push("doubled punctuation");
  if (/\s[,;:)]|\s\.(?!\d)/.test(text)) p.push("space before punctuation");
  if (/\p{L}[.,]\d/u.test(text)) p.push("missing space before a number");
  if (/\*/.test(text)) p.push("leftover emphasis markup");
  // Items numbered "1) … 2) …" inside a sentence (3459) are printed text.
  const parens = text.replace(/(?<=^|\s)\d\)(?=\s)/g, "");
  if ((parens.match(/\(/g) ?? []).length !== (parens.match(/\)/g) ?? []).length)
    p.push("unbalanced parentheses");
  return p;
}

/** Words that can sit between a subject pronoun and its verb. */
export const ADVERB =
  /^(?:\w+ly|also|not|still|then|only|never|always|already|again|now|just|even)$/i;

const NOT_VERB = new Set([
  "always",
  "perhaps",
  "sometimes",
  "as",
  "his",
  "this",
  "its",
  "unless",
  "less",
  "thus",
  "himself",
  "herself",
  "themselves",
  "yes",
  "us",
]);

/** Plural (they) form of a third-person singular present verb, or undefined. */
export function pluralVerb(v: string): string | undefined {
  const lower = v.toLowerCase();
  const fixed: Record<string, string> = {
    is: "are",
    was: "were",
    has: "have",
    does: "do",
    goes: "go",
    "doesn’t": "don’t",
    "isn’t": "aren’t",
    "wasn’t": "weren’t",
    "hasn’t": "haven’t",
    "doesn't": "don't",
    "isn't": "aren't",
    "wasn't": "weren't",
    "hasn't": "haven't",
  };
  let out: string | undefined = fixed[lower];
  if (out === undefined) {
    if (NOT_VERB.has(lower) || !/^[a-z]{3,}s$/.test(lower) || /(ss|us|is|ous)$/.test(lower))
      return undefined;
    if (/[^aeiou]ies$/.test(lower)) out = lower.slice(0, -3) + "y";
    else if (/(sh|ch|x|z|ss)es$/.test(lower)) out = lower.slice(0, -2);
    else out = lower.slice(0, -1);
  }
  return v[0] === v[0]!.toUpperCase() ? out[0]!.toUpperCase() + out.slice(1) : out;
}

/**
 * They/them agreement: "they" followed by a singular present verb
 * ("they knows", "they actually believes", "they was").
 */
export function agreementProblems(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b[Tt]hey\b/g)) {
    const words = text
      .slice(m.index + 4)
      .trimStart()
      .split(/\s+/)
      .slice(0, 6);
    let k = 0;
    while (k < words.length && ADVERB.test(words[k]!)) k++;
    const verb = words[k]?.replace(/[.,;:)\]”]+$/, "");
    if (verb && pluralVerb(verb) !== undefined)
      out.push(`they/them agreement: “they ${words.slice(0, k + 1).join(" ")}”`);
  }
  return out;
}

function elementLists(blocks: Block[]): ElementItem[][] {
  const out: ElementItem[][] = [];
  for (const b of blocks) {
    if (typeof b === "string" || Array.isArray(b)) continue;
    if ("elements" in b) {
      if (!b.plain) out.push(b.elements); // plain lists keep printed punctuation
    } else if ("opt" in b) out.push(...elementLists(b.opt));
  }
  return out;
}

/** The computed punctuation and AND must be ones the printed markup allows. */
export function markupProblems(t: Template, input: RenderInput): string[] {
  t = expandRepeats(t, input.answers).template;
  const p: string[] = [];
  const ctx = { answers: input.answers, flags: DEFAULT_FLAGS };
  const qs = new Map((t.questions ?? []).map((q) => [q.id, q]));
  for (const list of elementLists(t.body)) {
    const pos = includedPositions(
      list,
      (e) => e.if === undefined || evalCondition(e.if, ctx),
      (g) => {
        if (g.if !== undefined && !evalCondition(g.if, ctx)) return [];
        if (g.when !== undefined && !evalCondition(g.when, ctx)) return [];
        const q = qs.get(g.alt);
        const a = input.answers[g.alt];
        if (!q || q.type === "boolean" || q.type === "count") return [];
        return q.options
          .map((o, i) => ((Array.isArray(a) ? a.includes(o.id) : a === o.id) ? i : -1))
          .filter((i) => i >= 0);
      },
    );
    pos.forEach((x, i) => {
      const last = i === pos.length - 1;
      const els: Element[] =
        x.kind === "element" ? [x.e] : x.selected.flatMap((k) => x.g.options[k]!.elements);
      // In a group, only the final element of the final alternative can end the list.
      els.forEach((e, k) => {
        // An element whose printed punctuation is recorded as a misprint
        // (an erratum anchored in it) follows rule 3 without this check.
        if (toInlines(e.text).some((x) => typeof x === "object" && "erratum" in x)) return;
        const end = computeEnd(e.end, last && k === els.length - 1);
        if (e.end === ";" && end !== ";")
          p.push(`element ${e.n}: printed ";" but it is the last element`);
        if (e.end === "." && end !== ".")
          p.push(`element ${e.n}: printed "." but it is not the last element`);
      });
      if (x.kind !== "element") return;
      const e = x.e;
      // A conjunction printed unbracketed before a required element is always
      // shown; it must then not be the first element.
      if (
        e.and !== undefined &&
        e.if === undefined &&
        !e.and.startsWith("[") &&
        e.label !== "with-and" &&
        i === 0
      )
        p.push(`element ${e.n}: printed ${e.and} but it is the first element`);
    });
  }
  return p;
}

/** Every problem the property tests look for in one rendering. */
export function renderProblems(
  t: Template,
  input: RenderInput,
  r: RenderResult = render(t, input, "annotated"),
): string[] {
  const problems: string[] = [];
  if (r.unanswered.length) problems.push(`unanswered: ${r.unanswered.join(", ")}`);
  if (r.missingFields.length) problems.push(`missing: ${r.missingFields.join(", ")}`);
  for (const b of r.blocks) {
    const text = b.runs.map((x) => x.text).join("");
    for (const pr of textProblems(text)) {
      // A recorded misprint is reproduced as printed (1002's "not guilty.].").
      if (pr === "doubled punctuation" && b.errata?.length) continue;
      problems.push(`${pr}: ${JSON.stringify(text)}`);
    }
    if (
      b.kind !== "conj" &&
      !b.keepCase &&
      !/^(?:\([0-9a-z]{1,3}\) )?[\p{Lu}\p{N}“"‘]/u.test(text)
    ) {
      problems.push(`block does not start with a capital: ${JSON.stringify(text.slice(0, 40))}`);
    }
    // A paragraph that is empty, or only a connector with punctuation (a
    // "[AND <Repeat for each …>.]" placeholder rendered without its note,
    // 2125). A bare "AND" paragraph is printed text (1145, 2352).
    if (b.kind !== "conj" && /^(?:(?:AND|OR|and|or)?\s*[.,;:])?$/.test(text.trim()))
      problems.push(`empty or connector-only block: ${JSON.stringify(text)}`);
  }
  // Every element list (a run of element blocks) must end with a period
  // unless its last item introduces a sub-list (":").
  r.blocks.forEach((b, i) => {
    if (b.kind === "p" && b.depth > 0) {
      const after = r.blocks.slice(i + 1).find((x) => x.kind !== "conj");
      const text = b.runs.map((x) => x.text).join("");
      if (!(after && after.depth === b.depth) && !/[.:?]$/.test(text) && !b.errata?.length)
        problems.push(`element list does not end with a period: ${text}`);
      return;
    }
    if (b.kind !== "element") return;
    const next = r.blocks.slice(i + 1).find((x) => x.kind !== "conj");
    if (next && next.kind === "element" && next.depth === b.depth) return;
    // An alternative paragraph continuing the element (1124's "OR" / "The
    // defendant believed …") carries the list's end instead.
    if (next && next.kind === "p" && next.depth === b.depth && b.depth > 0) return;
    // A paragraph finishing the list's sentence ("…;" / "then you may …", 2220).
    if (next && next.kind === "p" && next.keepCase) return;
    // A sub-list's last item continues its parent list ("…; or" then the next element).
    if (next && next.kind === "element" && next.depth < b.depth) return;
    const text = b.runs.map((x) => x.text).join("");
    // A block that carries an erratum ends as printed, flaws included.
    if (!/[.:?]$/.test(text) && !b.errata?.length)
      problems.push(`element list does not end with a period: ${text}`);
  });
  problems.push(...markupProblems(t, input));
  if (Object.values(input.people).some((x) => x.pronouns === "they"))
    problems.push(...agreementProblems(toPlainText(r)));
  return problems;
}
