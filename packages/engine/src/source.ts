/**
 * Source mode: re-emit the official markup with no choices applied.
 *
 * Used only by the round-trip test: `renderSource(template)` must equal the
 * normalized official text of the instruction, paragraph for paragraph and
 * character for character.
 */

import { BLANK, canonicalSource } from "./text.ts";
import type {
  AltParagraphsBlock,
  Block,
  Element,
  ElementItem,
  Inline,
  InlineNode,
  Template,
  Unbalanced,
} from "./types.ts";
import { isElement, isGroup, isNoteItem, toInlines } from "./walk.ts";

export function renderSource(t: Template): string[] {
  return blocks(t.body).map(canonicalSource);
}

function inlines(xs: Inline[] | string): string {
  return toInlines(xs).map(inline).join("");
}

function inline(n: Inline): string {
  if (typeof n === "string") return n;
  return renderInlineSource(n);
}

export function renderInlineSource(n: InlineNode): string {
  if ("em" in n) return `*${inlines(n.em)}*`;
  if ("field" in n) {
    if (n.noBlank) return `<${n.hint ?? ""}>`;
    const blank = BLANK + (n.possessive ?? "");
    if (n.printedHint !== undefined) return blank + n.printedHint;
    return n.hint !== undefined ? `${blank} <${n.hint}>` : blank;
  }
  if ("opt" in n) return wrap("[", inlines(n.opt), "]", n);
  if ("options" in n) {
    const miss = "any" in n ? n.slashMissing?.before : undefined;
    const alts = n.options.map((o, i) => (i > 0 && i !== miss ? "/" : "") + inlines(o)).join("");
    return "bare" in n && n.bare ? alts : wrap("(", alts, ")", n);
  }
  if ("sep" in n) {
    const w = n.italic ? `*${n.printed ?? n.sep}*` : (n.printed ?? n.sep);
    return n.printed !== undefined ? w : `[${w}]`;
  }
  if ("pronoun" in n) return n.bare ? n.forms.join("/") : `(${n.forms.join("/")})`;
  if ("agree" in n) return n.alt ? `(${n.sg}/${n.pl})` : n.sg;
  if ("note" in n) return `<${n.note}>${n.after ?? ""}`;
  if ("erratum" in n) return n.printed ?? "";
  // Repeatable content: source prints the copies CALCRIM prints (ADR 0008).
  if ("repeat" in n) return n.copies.map(inlines).join("");
  const never: never = n;
  throw new Error(`unknown inline node ${JSON.stringify(never)}`);
}

/** Wrap in brackets, leaving out any the official text doesn't print (errata). */
function wrap(open: string, s: string, close: string, u: Unbalanced): string {
  return (u.unopened ? "" : open) + s + (u.unclosed ? "" : close);
}

const unbracketed = (s: string): string => s.replace(/^\[|\]$/g, "");

function blocks(bs: Block[]): string[] {
  const out: string[] = [];
  for (const b of bs) {
    const lines = block(b);
    // An optional block opening mid-paragraph (2330) continues the line before it.
    if (
      typeof b === "object" &&
      !Array.isArray(b) &&
      "opt" in b &&
      b.joined &&
      out.length &&
      lines.length
    ) {
      out[out.length - 1] += " " + lines[0]!;
      out.push(...lines.slice(1));
    } else out.push(...lines);
  }
  return out;
}

function block(b: Block): string[] {
  if (typeof b === "string" || Array.isArray(b)) return [inlines(b)];
  if ("p" in b) return [inlines(b.p)];
  if ("bullet" in b) return [`• ${inlines(b.bullet)}`];
  if ("note" in b) return [b.printed ?? `<${b.note}>`];
  if ("opt" in b) return bracket(blocks(b.opt), b);
  if ("elements" in b) return b.elements.flatMap(elementItem);
  if ("alts" in b) return altParagraphs(b);
  if ("repeat" in b) return blocks(b.copies);
  const never: never = b;
  throw new Error(`unknown block ${JSON.stringify(never)}`);
}

function bracket(paras: string[], u: Unbalanced = {}): string[] {
  if (paras.length === 0) return [wrap("[", "", "]", u)];
  const out = paras.slice();
  if (!u.unopened) out[0] = "[" + out[0]!;
  if (!u.unclosed) out[out.length - 1] = out[out.length - 1]! + "]";
  return out;
}

function elementItem(it: ElementItem): string[] {
  if (isNoteItem(it)) return [it.printed ?? `<${it.note}>`];
  if (isElement(it)) return element(it);
  if ("repeat" in it) return it.copies.flatMap(element);
  if (isGroup(it)) {
    const lines = it.options.flatMap((o, i) => [
      ...(i > 0 && it.or !== undefined ? [it.or] : []),
      ...(o.note !== undefined ? [`<${o.note}>`] : []),
      ...(it.bare ? o.elements.flatMap(element) : bracket(o.elements.flatMap(element), o)),
    ]);
    if (it.if !== undefined && it.andOutside && it.and !== undefined)
      return [it.and, ...bracket(lines, it)];
    const paras = it.and !== undefined ? [it.and, ...lines] : lines;
    return it.if !== undefined ? bracket(paras, it) : paras;
  }
  throw new Error(`unknown element item ${JSON.stringify(it)}`);
}

function element(e: Element): string[] {
  const cont = (e.continuation?.options ?? []).flatMap((o) => [
    ...(o.note !== undefined ? [`<${o.note}>`] : []),
    `[${inlines(o.text)}]`,
  ]);
  return [...elementLines(e), ...cont];
}

function altParagraphs(b: AltParagraphsBlock, label?: string): string[] {
  return b.options.flatMap((o, k) => [
    ...(k > 0 && b.or !== undefined ? [b.or] : []),
    ...(o.note !== undefined ? [`<${o.note}>`] : []),
    `${b.bulleted ? "• " : ""}${k === 0 && label !== undefined ? `${label}. ` : ""}${
      o.endOutside ? `[${inlines(o.text)}]${o.end}` : `[${inlines(o.text)}${o.end}]`
    }`,
  ]);
}

function elementLines(e: Element): string[] {
  if (e.andUnclosed && e.and !== undefined) e = { ...e, and: e.and.replace(/\]$/, "") };
  if (e.paras && toInlines(e.text).some((x) => x !== "")) {
    const lead = `${e.n}. ${inlines(e.text)}${e.end}`;
    const lines = [lead, ...altParagraphs(e.paras)];
    return e.and !== undefined ? [e.and, ...lines] : lines;
  }
  if (e.paras) {
    const lines = altParagraphs(e.paras, e.n);
    return e.and !== undefined ? [e.and, ...lines] : lines;
  }
  const body = `${inlines(e.text)}${e.end}`;
  const stray = e.strayOpen ? "[" : "";
  const note = e.note !== undefined ? [`<${e.note}>`] : [];
  // An element in a group may print its number outside its alternative's
  // bracket ("5A. […]", 2432): `label: outside` then brackets the body.
  const wrapped = (s: string): string =>
    e.if !== undefined || e.label === "outside" ? wrap("[", s, "]", e) : s;
  // "(1)", "(a)" and "•" labels are printed without a period.
  const lab = /^\([\da-z]+\)$|^•$/.test(e.n) ? e.n : `${e.n}.`;
  if (e.label === "outside")
    return [...(e.and !== undefined ? [e.and] : []), ...note, `${stray}${lab} ${wrapped(body)}`];
  if (e.label === "bracketed")
    return [...(e.and !== undefined ? [e.and] : []), ...note, `${stray}[${e.n}.] ${wrapped(body)}`];
  if (e.label === "with-and")
    return [
      `[${unbracketed(e.and ?? "")}`,
      ...note,
      e.strayClose ? `${e.n}. ]${wrapped(body)}` : `${e.n}.] ${wrapped(body)}`,
    ];
  const line = `${stray}${lab} ${body}`;
  if (e.andOutside && e.and !== undefined) return [e.and, ...note, ...bracket([line], e)];
  const paras = e.and !== undefined ? [e.and, ...note, line] : [...note, line];
  if (e.span !== undefined) {
    const out = paras.slice();
    if (e.span === "start") out[0] = "[" + out[0]!;
    if (e.span === "end") out[out.length - 1] = out[out.length - 1]! + "]";
    return out;
  }
  return e.if !== undefined ? bracket(paras, e) : paras;
}
