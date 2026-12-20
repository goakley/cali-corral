/**
 * Deterministic auto-drafter (maintainer tooling; no AI).
 *
 * Parses an instruction's normalized official text into a skeleton template:
 * every bracket becomes a yes/no question, every alternative a pick-one (or
 * pick-one-or-more when it has [or]/[and] connectors), every blank a free-text
 * field, recognizable pronoun pairs bind to the defendant. The skeleton is
 * structurally faithful but semantically naive (no shared questions, people
 * roles, agreement or computed punctuation), so a human or reviewed AI pass
 * must still finish it. Its main use in Phase 0 is measuring how much of the
 * corpus the format can represent mechanically.
 *
 *   node scripts/autodraft.ts [--out DIR] [--report FILE] [--force] [--keep-failing] [ids...]
 *
 * --out writes passing drafts (never overwriting a template unless --force);
 * --keep-failing also writes drafts that parse but fail a check, to finish by hand.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { Document, visit } from "yaml";
import { renderSource } from "../src/source.ts";
import { theyForm } from "../src/pronouns.ts";
import type {
  Block,
  AltParagraph,
  AltParagraphsBlock,
  AnyNode,
  Element,
  ElementGroup,
  ElementItem,
  Inline,
  InlineNode,
  NoteBlock,
  Question,
  Template,
} from "../src/types.ts";
import { validateTemplate } from "../src/validate.ts";
import { isElement, isGroup, toInlines } from "../src/walk.ts";
import { inputArb } from "../test/arbitrary.ts";
import { bodySha256, EXTRACTED_DIR, RELEASE, type ExtractedRecord } from "../test/corpus.ts";
import { renderProblems } from "../test/problems.ts";
import { enrich, type Todo } from "./enrich.ts";

class DraftError extends Error {
  category: string;
  constructor(category: string, message: string) {
    super(message);
    this.category = category;
  }
}

// ---------------------------------------------------------------------------
// Inline parsing

type Tok =
  | { t: "text"; v: string }
  | { t: "[" }
  | { t: "]" }
  | { t: "(" }
  | { t: ")" }
  | { t: "/" }
  | { t: "blank"; hint?: string; possessive?: string }
  | { t: "note"; v: string }
  | { t: "em"; v: string };

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let buf = "";
  const flush = (): void => {
    if (buf) out.push({ t: "text", v: buf });
    buf = "";
  };
  while (i < s.length) {
    const c = s[i]!;
    if (s.startsWith("______", i)) {
      flush();
      i += 6;
      // "______’s <insert name …>": a possessive between the blank and its hint
      const poss = /^(’s|'s|’)(?= <)/.exec(s.slice(i))?.[1];
      if (poss) i += poss.length;
      if (s.startsWith(" <", i)) {
        const end = matchAngle(s, i + 1);
        out.push({ t: "blank", hint: s.slice(i + 2, end), ...(poss ? { possessive: poss } : {}) });
        i = end + 1;
      } else out.push({ t: "blank" });
      continue;
    }
    if (c === "<") {
      flush();
      const end = matchAngle(s, i);
      out.push({ t: "note", v: s.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (c === "*") {
      const end = s.indexOf("*", i + 1);
      if (end < 0) throw new DraftError("emphasis", "unbalanced emphasis");
      flush();
      out.push({ t: "em", v: s.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    // "stress and/or trauma" (3590, 3220): a slash between words is text, not
    // alternatives; "(and/or)" is still a choice.
    if (
      c === "/" &&
      /\s(and)$/.test(s.slice(Math.max(0, i - 4), i)) &&
      /^or\s/.test(s.slice(i + 1, i + 4))
    ) {
      buf += c;
      i++;
      continue;
    }
    if (c === "[" || c === "]" || c === "(" || c === ")" || c === "/") {
      flush();
      out.push({ t: c });
      i++;
      continue;
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

function matchAngle(s: string, start: number): number {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === "<") depth++;
    else if (s[i] === ">" && --depth === 0) return i;
  }
  throw new DraftError("note", "unbalanced angle brackets");
}

/** Marks an option that is a bound pronoun (removed before output). */
const PRONOUN_MARK = "\u0000pronoun";
const PRONOUN_PAIRS = new Set(["he/she", "him/her", "his/her", "his/hers", "himself/herself"]);
// A word connector may be printed with a space inside its bracket: "[or ]"
// (1704, 3225), "[ or]" (3218).
const SEP_RE = /^\[(\s*(?:or|and|nor|and\/or)\s*|\s*,\s*|;)\]$/;

class Drafter {
  questions: Question[] = [];
  private n = 0;
  private fields = 0;

  /** Save state so a failed speculative parse leaves no stray questions. */
  snapshot(): () => void {
    const q = this.questions.slice();
    const n = this.n;
    const f = this.fields;
    return () => {
      this.questions = q;
      this.n = n;
      this.fields = f;
    };
  }

  q(type: "boolean"): string;
  q(type: "choice" | "multi", labels: string[]): string;
  q(type: Question["type"], labels: string[] = []): string {
    const id = `q${++this.n}`;
    if (type === "boolean") this.questions.push({ id, type });
    else if (type === "count") throw new Error("autodraft doesn't draft count questions");
    else
      this.questions.push({
        id,
        type,
        options: labels.map((l, i) => ({ id: `o${i + 1}`, label: l || `option ${i + 1}` })),
      });
    return id;
  }

  field(hint?: string): Inline {
    const f = `text.f${++this.fields}`;
    return hint === undefined ? { field: f } : { field: f, hint };
  }

  /** Parse a paragraph's inline content. */
  inline(s: string): Inline[] {
    const toks = tokenize(s);
    let i = 0;
    const seq = (stop: Set<string>): Inline[] => {
      const out: Inline[] = [];
      while (i < toks.length) {
        const tk = toks[i]!;
        if (stop.has(tk.t)) return out;
        i++;
        switch (tk.t) {
          case "text":
            out.push(tk.v);
            break;
          case "blank": {
            const f = this.field(tk.hint);
            out.push(
              tk.possessive && typeof f === "object" ? { ...f, possessive: tk.possessive } : f,
            );
            break;
          }
          case "note":
            out.push({ note: tk.v });
            break;
          case "em":
            out.push({ em: tk.v });
            break;
          case "[": {
            const alts: Inline[][] = [seq(new Set(["]", "/"]))];
            while (toks[i]?.t === "/") {
              i++;
              alts.push(seq(new Set(["]", "/"])));
            }
            if (toks[i]?.t !== "]") throw new DraftError("brackets", "unclosed [");
            i++;
            const flat = alts.map((a) =>
              a.every((x) => typeof x === "string") ? a.join("") : null,
            );
            if (alts.length === 1) out.push({ opt: alts[0]!, if: this.q("boolean") });
            else if (flat.join("/") === "and/or")
              out.push({ opt: ["and/or"], if: this.q("boolean") });
            else {
              // [grand/petty] or [a/[or] b]: an optional pick-one (or pick-one-or-more)
              // printed without parentheses. Only plain words and connectors.
              const restore = this.snapshot();
              const c = this.alternatives(alts);
              const simple = (c as { options?: (Inline[] | string)[] }).options?.every((o) =>
                toInlines(o).every((x) => typeof x !== "string" || !/[()]/.test(x)),
              );
              if (!("pronoun" in c) && !simple) {
                restore();
                throw new DraftError("brackets", "bare alternatives with markup inside");
              }
              out.push({ opt: [{ ...c, bare: true as const }], if: this.q("boolean") });
            }
            break;
          }
          case "(": {
            const alts: Inline[][] = [seq(new Set([")", "/"]))];
            while (toks[i]?.t === "/") {
              i++;
              alts.push(seq(new Set([")", "/"])));
            }
            if (toks[i]?.t !== ")") throw new DraftError("parens", "unclosed (");
            i++;
            if (alts.length === 1) out.push("(", ...alts[0]!, ")");
            else out.push(this.alternatives(alts));
            break;
          }
          case "]":
          case ")":
          case "/":
            // stray closer outside a group: keep as text
            out.push(tk.t);
            break;
        }
      }
      return out;
    };
    const res = seq(new Set());
    return res;
  }

  /** Turn parsed alternatives into a choice, any or pronoun node. */
  alternatives(alts: Inline[][]): InlineNode {
    const plain = alts.map((a) => (a.every((x) => typeof x === "string") ? a.join("") : null));
    if (plain.every((p) => p !== null)) {
      const key = plain.map((p) => p!.toLowerCase()).join("/");
      if (PRONOUN_PAIRS.has(key) || /^(he\/she\/they|him\/her\/them|his\/her\/their)$/.test(key)) {
        if (theyForm(plain as string[])) return { pronoun: "defendant", forms: plain as string[] };
      }
    }
    // (he/she/[or] someone else/…): the pronoun pair is one option, a bare
    // pronoun bound to a person, as in 3470.
    const first2 = alts
      .slice(0, 2)
      .map((a) => (a.length === 1 && typeof a[0] === "string" ? a[0] : null));
    if (
      alts.length > 2 &&
      first2[0] !== null &&
      first2[1] !== null &&
      PRONOUN_PAIRS.has(`${first2[0]}/${first2[1]}`.toLowerCase()) &&
      theyForm(first2 as string[])
    ) {
      const pron: Inline = { pronoun: "defendant", forms: first2 as string[], bare: true };
      return this.alternatives([[PRONOUN_MARK, pron], ...alts.slice(2)]);
    }
    // Connectors: an option that starts with [or]/[and]/... or ends with [,]
    let usesSep = false;
    let usesPunct = false;
    const opts = alts.map((a) => {
      const out: Inline[] = [];
      // First and last positions, ignoring whitespace-only text ("infraction[,] /").
      const blank = (x: Inline | undefined): boolean => typeof x === "string" && x.trim() === "";
      let first = 0;
      while (first < a.length - 1 && blank(a[first])) first++;
      let lastK = a.length - 1;
      while (lastK > 0 && blank(a[lastK])) lastK--;
      a.forEach((x, k) => {
        // "[(,/;)]": a series separator the drafter picks (1353)
        if (
          typeof x === "object" &&
          "opt" in x &&
          Array.isArray(x.opt) &&
          x.opt.length === 1 &&
          typeof x.opt[0] === "object" &&
          "choice" in x.opt[0] &&
          x.opt[0].choice !== undefined &&
          x.opt[0].options.map((o) => (typeof o === "string" ? o : o.join(""))).join("/") ===
            ",/;" &&
          (k === first || k === lastK)
        ) {
          this.dropQuestion(x.if);
          this.dropQuestion(x.opt[0].choice);
          usesSep = true;
          usesPunct = true;
          out.push({ sep: "(,/;)" });
          return;
        }
        if (
          typeof x === "object" &&
          "opt" in x &&
          x.opt.length === 1 &&
          typeof x.opt[0] === "string"
        ) {
          const sep = `[${x.opt[0]}]`;
          // A trailing run of connectors counts too: "planting[,] [or]/" (2370).
          const isSep = (y: Inline | undefined): boolean =>
            typeof y === "object" &&
            "opt" in y &&
            y.opt.length === 1 &&
            typeof y.opt[0] === "string" &&
            SEP_RE.test(`[${y.opt[0]}]`);
          const trailing = a.slice(k + 1).every((y) => blank(y) || isSep(y));
          if (SEP_RE.test(sep) && (k === first || k === lastK || trailing)) {
            this.dropQuestion(x.if);
            usesSep = true;
            out.push({ sep: x.opt[0] });
            return;
          }
        }
        out.push(x);
      });
      return out;
    });
    for (const o of opts) if (o[0] === PRONOUN_MARK) o.shift();
    const labels = opts.map((o) =>
      typeof o[0] === "object" && "pronoun" in o[0]
        ? `the defendant (${o[0].forms.join("/")})`
        : o
            .filter((x) => typeof x === "string")
            .join("")
            .trim(),
    );
    if (usesSep) {
      const node: AnyNode = { any: this.q("multi", labels), options: opts };
      if (usesPunct) node.punct = this.q("choice", [",", ";"]);
      return node;
    }
    return { choice: this.q("choice", labels), options: opts };
  }

  dropQuestion(id: string): void {
    this.questions = this.questions.filter((q) => q.id !== id);
  }
}

// ---------------------------------------------------------------------------
// Block parsing

const EL_RE =
  /^(\d+[A-Z]?(?:i{1,3}v?)?|_{3,}|\(\d+(?:\/\d+)+\)[A-Z]?|\(\d+[A-Z]\/\d+\)|\[\d+\/\d+\]|\([A-H](?:\/[A-H])+\)|[a-h]|[A-H]\d?|[A-H]\(\d\))\. (.*)$|^(\(\d+\)|\([a-h]\)|•) (.*)$/s;

/** Numbering style of a printed element label. */
function labelStyle(n: string): "number" | "alpha" | "upper" | "prefixed" | "paren" | "bullet" {
  if (/^\(\d+\)$/.test(n)) return "paren";
  if (n === "•") return "bullet"; // bullets inside an element list (2140)
  if (/^\([a-h]\)$/.test(n)) return "alpha"; // "(a)", kept as printed
  if (/^[A-H]\d$/.test(n)) return "prefixed";
  if (/^\([A-H](?:\/[A-H])+\)$|^[A-H]\(\d\)$/.test(n)) return "upper"; // "(A/B)", "B(1)" // "(A/B)": the letter depends on what is given
  return /^[a-h]$/.test(n) ? "alpha" : /^[A-H]$/.test(n) ? "upper" : "number";
}
const END_RE = /(\(;\/\.\)|\(\.\/;\)|\(;\/\)|\(;\/,\)|[;.:])$/;
const CONJ = new Set(["AND", "[AND]", "OR", "[OR]", "BUT"]);
const ALT_NOTE = /^<(?:Give )?Alternative [^<>]*>$/;

/** True when s starts with "[" whose matching "]" is its last character. */
function wholeBracket(s: string): boolean {
  if (!s.startsWith("[") || !s.endsWith("]")) return false;
  let depth = 0;
  const t = s.replace(/<[^<>]*>/g, (m) => "x".repeat(m.length));
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "[") depth++;
    else if (t[i] === "]" && --depth === 0) return i === t.length - 1;
  }
  return false;
}

function bracketSpan(paras: string[], start: number): number {
  // index of the paragraph that closes a bracket opened at the start of paras[start]
  let depth = 0;
  for (let p = start; p < paras.length; p++) {
    for (const ch of paras[p]!.replace(/<[^>]*>/g, "")) {
      if (ch === "[") depth++;
      else if (ch === "]") depth--;
    }
    if (depth <= 0) return p;
  }
  throw new DraftError("brackets", "bracket never closes");
}

export function draftRecord(rec: ExtractedRecord): Template {
  return draft({ ...rec, body: rec.body.slice() });
}

function draft(rec: ExtractedRecord): Template {
  const d = new Drafter();
  const paras = rec.body;

  /**
   * Elements whose number sits outside the usual brackets (rendering rule 11):
   * "[1.] text" or "[1.] [text]" (label bracketed), "1. [text]" (label
   * outside an optional element), and "2.] text" after "[AND" (with-and).
   */
  function labeledElement(line: string, and?: string): Element | undefined {
    const LBL = "(\\d+[A-Z]?|\\(\\d+(?:\\/\\d+)+\\))";
    const bracketed = new RegExp(`^\\[${LBL}\\.\\] (.*)$`, "s").exec(line);
    const withAnd = and !== undefined ? new RegExp(`^${LBL}\\.\\] (.*)$`, "s").exec(line) : null;
    const outside = new RegExp(`^${LBL}\\. (\\[.*\\])$`, "s").exec(line);
    const m = bracketed ?? withAnd ?? (outside && wholeBracket(outside[2]!) ? outside : null);
    if (!m) return undefined;
    let rest = m[2]!;
    let cond: string | undefined;
    if (wholeBracket(rest)) {
      rest = rest.slice(1, -1);
      cond = d.q("boolean");
    } else if (m === outside) return undefined;
    const e = parseElement(`${m[1]}. ${rest}`, cond, and);
    e.label = m === bracketed ? "bracketed" : m === withAnd ? "with-and" : "outside";
    return e;
  }

  /**
   * An element whose sentence ends mid-phrase ("…accomplished the intercourse
   * by") followed by alternatives that finish it, each "<Alternative …>" then
   * "[force, violence, …]": attach them and return the next paragraph index.
   */
  function continuation(e: Element, at: number): number {
    const last = toInlines(e.text).at(-1);
    if (e.end !== "" || typeof last !== "string" || /[.;:,?)\]]\s*$/.test(last)) return at;
    const opts: { note?: string; text: Inline[] }[] = [];
    let p = at;
    while (p < paras.length) {
      let note: string | undefined;
      let k = p;
      if (ALT_NOTE.test(paras[k] ?? "")) note = paras[k++]!.slice(1, -1);
      const b = paras[k];
      if (!b || !/^\[[a-z]/.test(b) || !wholeBracket(b)) break;
      opts.push({ ...(note !== undefined ? { note } : {}), text: d.inline(b.slice(1, -1)) });
      p = k + 1;
    }
    if (opts.length < 2) return at;
    const labels = opts.map((o, i) =>
      (o.note ?? `alternative ${i + 1}`).replace(/^(?:Give )?Alternative\s*/, ""),
    );
    e.continuation = { alt: d.q("choice", labels), options: opts };
    return p;
  }

  function altParagraphs(
    start: number,
    hi: number,
  ): { block: AltParagraphsBlock; next: number } | null {
    const restore = d.snapshot();
    const options: AltParagraph[] = [];
    let or: string | undefined;
    let bulleted: boolean | undefined;
    let p = start;
    for (;;) {
      let note: string | undefined;
      if (/^<[^<>]*>$/.test(paras[p] ?? "") && p + 1 < hi) note = paras[p++]!.slice(1, -1);
      const line = paras[p] ?? "";
      const isBullet = line.startsWith("• [");
      const body = isBullet ? line.slice(2) : line;
      if (p >= hi || !wholeBracket(body) || EL_RE.test(body.slice(1)) || /^\[•/.test(body)) break;
      if (bulleted !== undefined && bulleted !== isBullet) break;
      bulleted = isBullet;
      let inner = body.slice(1, -1);
      const em = END_RE.exec(inner);
      const end = em ? em[1]! : "";
      if (em) inner = inner.slice(0, -end.length);
      options.push({ ...(note !== undefined ? { note } : {}), text: d.inline(inner), end });
      p++;
      const conj = paras[p];
      if (conj && CONJ.has(conj) && (or === undefined || or === conj) && p + 1 < hi) {
        or = conj;
        p++;
        continue;
      }
      break;
    }
    // Needs at least two alternatives joined by a conjunction, and the run
    // must not end on a dangling conjunction.
    if (options.length < 2 || or === undefined || CONJ.has(paras[p - 1] ?? "")) {
      restore();
      return null;
    }
    const labels = options.map((o, i) => o.note ?? `alternative ${i + 1}`);
    const block: AltParagraphsBlock = { alts: d.q("multi", labels), or, options };
    if (bulleted) block.bulleted = true;
    return { block, next: p };
  }

  function parseElement(text: string, cond?: string, and?: string): Element {
    const m = EL_RE.exec(text);
    if (!m) throw new DraftError("elements", `not an element: ${text.slice(0, 40)}`);
    const label = m[1] ?? m[3]!;
    let body = m[2] ?? m[4]!;
    const em = END_RE.exec(body);
    const end = em ? em[1]! : "";
    if (em) body = body.slice(0, -end.length);
    const e: Element = { n: label, text: d.inline(body), end };
    if (and !== undefined) e.and = and;
    if (cond !== undefined) e.if = cond;
    return e;
  }

  /**
   * A run of alternatives, each an optional "<Alternative …>" note followed by
   * one bracketed span of elements, separated by a conjunction line or printed
   * back to back. Returns null (leaving no stray questions) when the shape
   * doesn't match, so the caller can fall back.
   */
  function parseGroup(
    start: number,
    hi = paras.length,
  ): { group: ElementGroup; next: number } | null {
    const restore = d.snapshot();
    const r = tryGroup(start, hi);
    if (!r) restore();
    return r;
  }

  function tryGroup(start: number, hi: number): { group: ElementGroup; next: number } | null {
    const options: ElementGroup["options"] = [];
    // The next alternative (its first line at `k`) has the first one's number.
    const num = (s: string | undefined): string | undefined => /^\[?\(?(\d+)/.exec(s ?? "")?.[1];
    const sameNumber = (k: number): boolean => {
      const a = num(options[0]?.elements[0]?.n);
      const b = num(paras[k]);
      return a === undefined || b === undefined || a === b;
    };
    let or: string | undefined;
    let p = start;
    let bare: boolean | undefined;
    for (;;) {
      let note: string | undefined;
      if (ALT_NOTE.test(paras[p] ?? "")) {
        note = paras[p]!.slice(1, -1);
        p++;
      }
      const first = paras[p];
      // Unbracketed alternatives (1304, 1305): elements up to the next note.
      const isLabeled = (s: string | undefined): boolean =>
        !!s && EL_RE.test(s) && !s.startsWith("•"); // bullets aren't alternatives' elements (1551)
      if (note !== undefined && isLabeled(first) && bare !== false) {
        const els: Element[] = [];
        while (p < hi && isLabeled(paras[p])) {
          try {
            els.push(parseElement(paras[p]!));
          } catch {
            return null;
          }
          p++;
        }
        options.push({ note, elements: els });
        bare = true;
        if (p < hi && ALT_NOTE.test(paras[p] ?? "") && sameNumber(p + 1)) continue;
        break;
      }
      if (bare) return null;
      bare = false;
      if (p >= hi || !first || !/^\[(\d+[A-Z]?(?:i{1,3}v?)?|[a-h])\. /.test(first)) return null;
      let close: number;
      try {
        close = bracketSpan(paras, p);
      } catch {
        return null;
      }
      if (close >= hi || !paras[close]!.endsWith("]")) return null;
      const lines = paras.slice(p, close + 1);
      lines[0] = lines[0]!.slice(1);
      lines[lines.length - 1] = lines[lines.length - 1]!.slice(0, -1);
      // A conjunction line between two elements of one alternative ("1. …;" /
      // "AND" / "2. …", 1808, 1820) is printed before the element that follows.
      const els: Element[] = [];
      let pending: string | undefined;
      for (const [k, l] of lines.entries()) {
        if (CONJ.has(l) && k > 0 && k < lines.length - 1 && pending === undefined) {
          pending = l;
          continue;
        }
        if (!EL_RE.test(l)) return null;
        try {
          const e = parseElement(l);
          if (pending !== undefined) e.and = pending as NonNullable<Element["and"]>;
          pending = undefined;
          els.push(e);
        } catch {
          return null;
        }
      }
      options.push({ ...(note !== undefined ? { note } : {}), elements: els });
      p = close + 1;
      if (p >= hi) break;
      const conj = paras[p];
      if (
        conj &&
        CONJ.has(conj) &&
        p + 1 < hi &&
        ALT_NOTE.test(paras[p + 1] ?? "") &&
        sameNumber(p + 2)
      ) {
        if (or !== undefined && or !== conj) return null;
        if (or === undefined && options.length > 1) return null; // mixed separators
        or = conj;
        p++;
        continue;
      }
      // alternatives printed back to back, with no conjunction between them;
      // a new element number starts a new group (2760: 2A…2G, then 3A…3G)
      if (or === undefined && ALT_NOTE.test(conj ?? "") && sameNumber(p + 1)) continue;
      break;
    }
    if (options.length < 2) return null;
    const labels = options.map((o, i) =>
      (o.note ?? `alternative ${i + 1}`).replace(/^(?:Give )?Alternative\s*/, ""),
    );
    const alt = d.q(or ? "multi" : "choice", labels);
    const group: ElementGroup = { alt, options };
    if (bare) group.bare = true;
    if (or !== undefined) group.or = or as NonNullable<ElementGroup["or"]>;
    return { group, next: p };
  }

  /**
   * "[1A. …;]" / "[OR]" / "[1B. …;]": bracketed alternatives of one element
   * printed without "<Alternative …>" notes (520, 2181) form one group, so
   * that given together they read "1A. …; OR 1B. …" rather than "1." and "2.".
   */
  function groupLetteredAlternatives(items: ElementItem[]): ElementItem[] {
    const out: ElementItem[] = [];
    const num = (it: ElementItem | undefined): string | undefined =>
      it && isElement(it) && !it.paras
        ? /^(\d+|\(\d+(?:\/\d+)+\))[A-Z]$/.exec(it.n)?.[1]
        : undefined;
    for (let k = 0; k < items.length; k++) {
      const first = items[k]!;
      const n0 = num(first);
      // Unbracketed "5A. …;" / "5B. …;" printed back to back are alternatives
      // chosen by the note before them (2302: "give paragraph 5B … instead of
      // paragraph 5A"): one bare pick-one group.
      if (n0 !== undefined && (first as Element).if === undefined) {
        const run: Element[] = [first as Element];
        let j = k + 1;
        while (
          num(items[j]) === n0 &&
          (items[j] as Element).if === undefined &&
          (items[j] as Element).and === undefined
        )
          run.push(items[j++] as Element);
        if (run.length >= 2) {
          const group: ElementGroup = {
            alt: d.q(
              "choice",
              run.map((e) => e.n),
            ),
            bare: true,
            options: run.map((e) => ({ elements: [e] })),
          };
          if (run[0]!.and !== undefined) {
            group.and = run[0]!.and;
            delete run[0]!.and;
          }
          out.push(group);
          k += run.length - 1;
          continue;
        }
      }
      const run: Element[] = [];
      if (n0 !== undefined && (first as Element).if !== undefined) {
        run.push(first as Element);
        let j = k + 1;
        while (
          num(items[j]) === n0 &&
          (items[j] as Element).if !== undefined &&
          ((items[j] as Element).and === "[OR]" || (items[j] as Element).and === "OR")
        )
          run.push(items[j++] as Element);
      }
      if (run.length < 2) {
        out.push(first);
        continue;
      }
      const or = run[1]!.and!;
      const options = run.map((e) => {
        d.dropQuestion(e.if!);
        const rest: Element = { ...e };
        delete rest.if;
        delete rest.and;
        delete rest.andOutside;
        return { elements: [rest] };
      });
      const group: ElementGroup = {
        alt: d.q(
          "multi",
          run.map((e) => e.n),
        ),
        or: or as NonNullable<ElementGroup["or"]>,
        options,
      };
      if (run[0]!.and !== undefined) group.and = run[0]!.and;
      out.push(group);
      k += run.length - 1;
    }
    return out;
  }

  function blocks(lo: number, hi: number): Block[] {
    const out: Block[] = [];
    let p = lo;
    let list: ElementItem[] | null = null;
    const closeList = (): void => {
      list = groupLetteredAlternatives(list ?? []);
      // Split where the label style changes (1. / a. / A.): a lettered run is
      // its own list, numbered with letters.
      const runs: ElementItem[][] = [];
      let cur: ElementItem[] = [];
      let curStyle: string | undefined;
      for (const it of list ?? []) {
        const st = isElement(it) ? labelStyle(it.n) : isGroup(it) ? "number" : undefined;
        if (
          st !== undefined &&
          curStyle !== undefined &&
          st !== curStyle &&
          cur.some((x) => !("note" in x && !("text" in x)))
        ) {
          runs.push(cur);
          cur = [];
        }
        if (st !== undefined) curStyle = st;
        cur.push(it);
      }
      if (cur.length) runs.push(cur);
      const styles = runs.map((r) => {
        const e = r.find(isElement);
        return e ? labelStyle(e.n) : undefined;
      });
      // A style seen earlier in the run, after a nested sub-list of another
      // style, continues that list (2045, 2140).
      const continues = styles.map(
        (st, k) =>
          k > 0 && st !== undefined && styles[k - 1] !== st && styles.slice(0, k).includes(st),
      );
      for (const [k, run] of runs.entries()) {
        // A numbered list of complete sentences (every item ends with "." or
        // "?") is a list of directions, not elements of a crime.
        const els = run.filter(isElement);
        if (!els.length && !run.some(isGroup)) {
          out.push(...(run as Block[]));
          continue;
        }
        const plain =
          els.length >= 2 &&
          run.every((it) => !isGroup(it)) &&
          els.every(
            (e) =>
              e.end === "." || (e.end === "" && /\?$/.test(String(toInlines(e.text).at(-1) ?? ""))),
          );
        const style = els.length ? labelStyle(els[0]!.n) : "number";
        out.push({
          elements: run,
          ...(continues[k] ? { continues: true as const } : {}),
          ...(plain ? { plain: true as const } : {}),
          ...(style === "alpha" || style === "upper" || style === "paren" || style === "bullet"
            ? { style }
            : {}),
          ...(style === "prefixed" && els[0] ? { prefix: els[0].n[0]! } : {}),
        });
      }
      list = null;
    };
    while (p < hi) {
      const s = paras[p]!;
      // Numbers outside the usual brackets ("[1.] …", "1. […]").
      const lab = /^\[[^\]]*\.\] |^\S+\. \[/.test(s) ? labeledElement(s) : undefined;
      if (lab) {
        list ??= [];
        list.push(lab);
        p++;
        continue;
      }
      // A bullet or "(a)" item is an element only inside an open element list
      // (2140's "4. … duties:" / "(a) …" / bullets); elsewhere it is a paragraph.
      const isEl =
        (EL_RE.test(s) && (list !== null || !/^(?:•|\([a-h]\)) /.test(s))) ||
        /^\[(\d+[A-Z]?|\(\d+\/\d+\)|\(\d+[A-Z]\/\d+\)|_{3,})\. /.test(s);
      // labeled alternatives: <Alternative 1A—…> [1A. …] [OR] <Alternative 1B—…> [1B. …]
      if (ALT_NOTE.test(s)) {
        const g = parseGroup(p);
        if (g) {
          list ??= [];
          list.push(g.group);
          p = g.next;
          continue;
        }
      }
      // element list items
      if (isEl || CONJ.has(s) || s === "[AND" || s === "[OR") {
        list ??= [];
        if ((s === "[AND" || s === "[OR") && ALT_NOTE.test(paras[p + 1] ?? "")) {
          // [AND <Alternative …> [3. …] <Alternative …> [3. …]]: an optional group
          let close = -1;
          try {
            close = bracketSpan(paras, p);
          } catch {
            /* reported below */
          }
          if (close > p && paras[close]!.endsWith("]]")) {
            const saved = paras[close]!;
            paras[close] = saved.slice(0, -1);
            const g = parseGroup(p + 1, close + 1);
            paras[close] = saved;
            if (g && g.next === close + 1) {
              g.group.and = s.slice(1);
              g.group.if = d.q("boolean");
              list.push(g.group);
              p = close + 1;
              continue;
            }
          }
          throw new DraftError("elements", "optional group shape not recognized");
        }
        if ((s === "[AND" || s === "[OR") && /^<[^<>]*>$/.test(paras[p + 1] ?? "")) {
          // [AND / <note> / 3. …]
          const next = paras[p + 2];
          if (!next || !next.endsWith("]") || !EL_RE.test(next))
            throw new DraftError("elements", "unclosed [AND");
          const e = parseElement(next.slice(0, -1), d.q("boolean"), s.slice(1));
          e.note = paras[p + 1]!.slice(1, -1);
          list.push(e);
          p += 3;
          continue;
        }
        if ((s === "[AND" || s === "[OR") && /^\S+\.\] /.test(paras[p + 1] ?? "")) {
          // [AND / 2.] text: the conjunction and the number share a bracket
          const e = labeledElement(paras[p + 1]!, s.slice(1));
          if (!e) throw new DraftError("elements", "unrecognized [AND / N.] element");
          list.push(e);
          p += 2;
          continue;
        }
        if (s === "[AND" || s === "[OR") {
          const next = paras[p + 1];
          if (!next || !next.endsWith("]")) throw new DraftError("elements", "unclosed [AND");
          list.push(parseElement(next.slice(0, -1), d.q("boolean"), s.slice(1)));
          p += 2;
          continue;
        }
        if (CONJ.has(s) && ALT_NOTE.test(paras[p + 1] ?? "")) {
          const g = parseGroup(p + 1);
          if (g) {
            g.group.and = s;
            list.push(g.group);
            p = g.next;
            continue;
          }
        }
        // AND / <note> / element: the note sits between the conjunction and its element.
        if (CONJ.has(s) && /^<[^<>]*>$/.test(paras[p + 1] ?? "")) {
          const note = paras[p + 1]!.slice(1, -1);
          const next = paras[p + 2];
          // A number placed outside the usual brackets is tried first.
          let e: Element | undefined = next ? labeledElement(next, s) : undefined;
          if (
            e === undefined &&
            next &&
            next.startsWith("[") &&
            next.endsWith("]") &&
            bracketSpan(paras, p + 2) === p + 2
          ) {
            e = parseElement(next.slice(1, -1), d.q("boolean"), s);
            e.andOutside = true;
          } else if (e === undefined && next && EL_RE.test(next))
            e = parseElement(next, undefined, s);
          if (!e)
            throw new DraftError("elements", "conjunction and note not followed by an element");
          e.note = note;
          list.push(e);
          p += 3;
          continue;
        }
        if (CONJ.has(s) && /^\[[^\]]*\.\] |^\S+\. \[/.test(paras[p + 1] ?? "")) {
          const e = labeledElement(paras[p + 1]!, s);
          if (e) {
            list.push(e);
            p += 2;
            continue;
          }
        }
        if (CONJ.has(s)) {
          const next = paras[p + 1];
          // "A; AND B." between unnumbered paragraphs: a literal printed line.
          if (next && !EL_RE.test(next) && !next.startsWith("[") && !list?.length) {
            out.push(s);
            p++;
            continue;
          }
          if (!next || !(EL_RE.test(next) || next.startsWith("["))) {
            throw new DraftError("elements", `conjunction not followed by an element`);
          }
          if (next.startsWith("[") && next.endsWith("]") && bracketSpan(paras, p + 1) === p + 1) {
            const e = parseElement(next.slice(1, -1), d.q("boolean"), s);
            e.andOutside = true;
            list.push(e);
          } else if (EL_RE.test(next)) {
            const e = parseElement(next, undefined, s);
            list.push(e);
            p = continuation(e, p + 2);
            continue;
          } else throw new DraftError("elements", "conjunction not followed by an element");
          p += 2;
          continue;
        }
        // "[3. …" / "4. …" / "5. …]": one bracket around several elements
        if (s.startsWith("[") && /^\[(\d+[A-Z]?|\(\d+\/\d+\))\. /.test(s)) {
          let close = -1;
          try {
            close = bracketSpan(paras, p);
          } catch {
            /* falls through */
          }
          const run = close > p ? paras.slice(p, close + 1) : [];
          if (run.length > 1 && run[run.length - 1]!.endsWith("]")) {
            const lines = run.slice();
            lines[0] = lines[0]!.slice(1);
            lines[lines.length - 1] = lines[lines.length - 1]!.slice(0, -1);
            // A conjunction line may sit between two of them (2624: "[3. …;" /
            // "AND" / "4. ….]"); it is printed before the element after it.
            const ok = lines.every(
              (l, k) =>
                EL_RE.test(l) ||
                (CONJ.has(l) && k > 0 && k < lines.length - 1 && !CONJ.has(lines[k - 1]!)),
            );
            if (ok && EL_RE.test(lines[0]!) && EL_RE.test(lines[lines.length - 1]!)) {
              const q = d.q("boolean");
              const els = lines.filter((l) => !CONJ.has(l));
              let pending: string | undefined;
              let k = 0;
              for (const l of lines) {
                if (CONJ.has(l)) {
                  pending = l;
                  continue;
                }
                const e = parseElement(l, q, pending);
                pending = undefined;
                e.span = k === 0 ? "start" : k === els.length - 1 ? "end" : "middle";
                list!.push(e);
                k++;
              }
              p = close + 1;
              continue;
            }
          }
        }
        if (s.startsWith("[") && s.endsWith("]") && bracketSpan(paras, p) === p) {
          list.push(parseElement(s.slice(1, -1), d.q("boolean")));
        } else {
          const e = parseElement(s);
          list.push(e);
          p = continuation(e, p + 1);
          continue;
        }
        p++;
        continue;
      }
      // a note between elements stays in the list if an element follows
      if (
        list &&
        /^<[^<>]*>$/.test(s) &&
        p + 1 < hi &&
        (EL_RE.test(paras[p + 1]!) || /^\[|^AND|^OR/.test(paras[p + 1]!))
      ) {
        list.push({ note: s.slice(1, -1) } as NoteBlock);
        p++;
        continue;
      }
      closeList();
      // Alternative paragraphs: [<note>] "[…]" or "• […]", joined by "[OR]".
      {
        const alts = altParagraphs(p, hi);
        if (alts) {
          out.push(alts.block);
          p = alts.next;
          continue;
        }
      }
      if (/^<[^<>]*>$/.test(s)) {
        out.push({ note: s.slice(1, -1) });
        p++;
        continue;
      }
      if (s.startsWith("[• ") && s.endsWith("]") && bracketSpan(paras, p) === p) {
        out.push({ opt: [{ bullet: d.inline(s.slice(3, -1)) }], if: d.q("boolean") });
        p++;
        continue;
      }
      if (s.startsWith("• ")) {
        out.push({ bullet: d.inline(s.slice(2)) });
        p++;
        continue;
      }
      if (s.startsWith("[")) {
        const close = bracketSpan(paras, p);
        if (close > p) {
          const last = paras[close]!;
          if (!last.endsWith("]"))
            throw new DraftError("brackets", "multi-paragraph bracket closes mid-paragraph");
          const inner = [paras[p]!.slice(1), ...paras.slice(p + 1, close), last.slice(0, -1)];
          const saved = paras.slice(p, close + 1);
          paras.splice(p, close - p + 1, ...inner);
          out.push({ opt: blocks(p, p + inner.length), if: d.q("boolean") });
          paras.splice(p, inner.length, ...saved);
          p = close + 1;
          continue;
        }
      }
      out.push(d.inline(s));
      p++;
    }
    closeList();
    return out;
  }

  const body = blocks(0, paras.length);
  return {
    schema: 1,
    id: rec.number,
    title: rec.title,
    source: {
      file: rec.source.file,
      release: RELEASE,
      revision_line: rec.revision_line ?? "",
      body_sha256: bodySha256(rec.body),
    },
    review: "machine-checked",
    questions: d.questions,
    body,
  };
}

// ---------------------------------------------------------------------------
// Run

export interface DraftResult {
  id: string;
  status: "pass" | "roundtrip" | "invalid" | "render" | "parse" | "enrich";
  category?: string;
  detail?: string;
  questions?: number;
  static?: boolean;
  todo?: Todo[];
}

type Stage = { status: DraftResult["status"]; category: string; detail: string } | undefined;

/** Schema, round trip and render checks; undefined when all pass. */
function verify(t: Template, rec: ExtractedRecord, runs: number): Stage {
  const issues = validateTemplate(JSON.parse(JSON.stringify(t)));
  if (issues.length)
    return {
      status: "invalid",
      category: "schema",
      detail: `${issues[0]!.path} ${issues[0]!.message}`,
    };
  const src = renderSource(t);
  if (src.join("\n") !== rec.body.join("\n")) {
    const k = src.findIndex((x, i) => x !== rec.body[i]);
    return {
      status: "roundtrip",
      category: "roundtrip",
      detail: `paragraph ${k}: ${src[k]?.slice(0, 80)}`,
    };
  }
  let problem: string | undefined;
  try {
    fc.assert(
      fc.property(inputArb(t), (input) => {
        const ps = renderProblems(t, input);
        if (ps.length) {
          problem = ps[0];
          return false;
        }
        return true;
      }),
      { numRuns: runs, seed: 1 },
    );
  } catch {
    const cat = (problem ?? "render").replace(/:.*$/s, "");
    return { status: "render", category: cat, detail: problem ?? "" };
  }
  return undefined;
}

function check(rec: ExtractedRecord, runs = 100): { t?: Template; r: DraftResult } {
  let raw: Template;
  try {
    raw = draft({ ...rec, body: rec.body.slice() });
  } catch (e) {
    const cat = e instanceof DraftError ? e.category : "crash";
    return {
      r: { id: rec.number, status: "parse", category: cat, detail: String((e as Error).message) },
    };
  }
  let t: Template;
  let todo: Todo[];
  try {
    ({ t, todo } = enrich(raw));
  } catch (e) {
    return {
      r: {
        id: rec.number,
        status: "enrich",
        category: "crash",
        detail: String((e as Error).message),
      },
    };
  }
  const bad = verify(t, rec, runs);
  if (bad) {
    // Report whether the problem comes from the skeleton or from enrichment.
    const rawBad = verify(raw, rec, runs);
    if (!rawBad)
      return {
        t,
        r: { id: rec.number, status: "enrich", category: bad.category, detail: bad.detail },
      };
    return { t, r: { id: rec.number, ...rawBad } };
  }
  return {
    t,
    r: {
      id: rec.number,
      status: "pass",
      questions: t.questions?.length ?? 0,
      static: (t.questions?.length ?? 0) === 0 && !rec.body.some((p) => p.includes("______")),
      todo,
    },
  };
}

/** Compact YAML in the style of the hand-written templates. */
export function templateYaml(t: Template): string {
  const doc = new Document(t);
  visit(doc, {
    Scalar(key, node) {
      // Quote every string value except plain ids, so any YAML parser reads it the same way.
      if (key !== "key" && typeof node.value === "string" && !/^[a-z][a-z0-9_]*$/.test(node.value))
        node.type = "QUOTE_DOUBLE";
    },
    Map(_k, node) {
      if (JSON.stringify(node.toJSON()).length <= 90) node.flow = true;
    },
    Seq(_k, node) {
      if (JSON.stringify(node.toJSON()).length <= 90) node.flow = true;
    },
  });
  const header =
    `# CALCRIM No. ${t.id}. Instruction text: Judicial Council of California, freely\n` +
    `# reproducible under Cal. Rules of Court, rule 2.1050(c). Template structure: CC0.\n`;
  return header + doc.toString({ lineWidth: 0, flowCollectionPadding: true });
}

function main(): void {
  const args = process.argv.slice(2);
  let outDir: string | undefined;
  let reportPath: string | undefined;
  let force = false;
  let keepFailing = false;
  const skipped: string[] = [];
  const ids: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out") outDir = args[++i];
    else if (args[i] === "--report") reportPath = args[++i];
    else if (args[i] === "--force") force = true;
    else if (args[i] === "--keep-failing") keepFailing = true;
    else ids.push(args[i]!);
  }
  const all = readdirSync(EXTRACTED_DIR)
    .filter((f) => /^\d{3,4}[A-Z]?\.json$/.test(f))
    .map((f) => f.replace(/\.json$/, ""));
  const results: DraftResult[] = [];
  for (const id of ids.length ? ids : all) {
    const rec = JSON.parse(
      readFileSync(join(EXTRACTED_DIR, `${id}.json`), "utf8"),
    ) as ExtractedRecord;
    const { t, r } = check(rec);
    results.push(r);
    if (outDir && t && (r.status === "pass" || keepFailing)) {
      const dest = join(outDir, `${id}.yaml`);
      // Never overwrite an authored template.
      if (existsSync(dest) && !force) skipped.push(id);
      else {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(dest, templateYaml(t));
      }
    }
  }
  const by = (k: keyof DraftResult) =>
    results.reduce<Record<string, number>>((m, r) => {
      const v = String(r[k] ?? "-");
      m[v] = (m[v] ?? 0) + 1;
      return m;
    }, {});
  const summary = {
    release: RELEASE,
    total: results.length,
    status: by("status"),
    failure_categories: by("category"),
    static_instructions: results.filter((r) => r.static).length,
    questions_per_passing_template: (() => {
      const qs = results
        .filter((r) => r.status === "pass")
        .map((r) => r.questions ?? 0)
        .sort((a, b) => a - b);
      return { median: qs[Math.floor(qs.length / 2)] ?? 0, max: qs[qs.length - 1] ?? 0 };
    })(),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (skipped.length) console.log(`kept existing templates: ${skipped.join(" ")}`);
  if (reportPath) writeFileSync(reportPath, JSON.stringify({ summary, results }, null, 2) + "\n");
}

if (import.meta.filename === process.argv[1]) main();
