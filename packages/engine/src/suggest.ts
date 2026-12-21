/**
 * Suggested answers. Suggestions are never applied silently: the UI offers
 * them as defaults the user confirms, and they are deterministic.
 */

import { conditionRefs, evalCondition } from "./condition.ts";
import type { Answer, Question, RenderInput, Template } from "./types.ts";

// Words starting with a vowel letter that take "a", and consonant letters that take "an".
const A_EXCEPTIONS = /^(uni|use|usu|uti|eu|one|once|ubiq|u\b)/i;
const AN_EXCEPTIONS = /^(hour|honest|honor|heir|[fhlmnrsx]\b|[fhlmnrsx]\.)/i;

/** "a" or "an" for the word that follows. */
export function article(next: string): "a" | "an" {
  const w = next.trim().replace(/^[“"‘']/, "");
  if (AN_EXCEPTIONS.test(w)) return "an";
  if (A_EXCEPTIONS.test(w)) return "a";
  return /^[aeiou]/i.test(w) ? "an" : "a";
}

function fieldValue(path: string, input: RenderInput): string | undefined {
  if (path === "count") return input.count;
  if (path.startsWith("text.")) return input.text?.[path.slice(5)];
  const [role, prop] = path.split(".") as [string, "name" | "title" | "agency"];
  return input.people[role]?.[prop];
}

/**
 * The words a choice or multi question puts after an article: the chosen
 * option's label (a multi's first chosen, in printed order). Nothing when
 * the label doesn't start with a plain word ("[or] …", "(his/her) …",
 * "___"), so no guess is made.
 */
function chosenWords(q: Question, input: RenderInput, t?: Template): string | undefined {
  if (q.type !== "choice" && q.type !== "multi") return undefined;
  // A linked choice takes the earlier question's answer when it maps (863:
  // "(a/an) (operator/driver/…)" repeating element 1's list).
  const link = t !== undefined ? linkOf(t.body, q.id) : undefined;
  if (link !== undefined && q.type === "choice") {
    const i = link.map.indexOf(String(input.answers[link.q]));
    const o = i >= 0 ? q.options[i] : undefined;
    if (o !== undefined) return /^[A-Za-z]/.test(o.label) ? o.label : undefined;
  }
  const a = input.answers[q.id];
  const picked = Array.isArray(a) ? a : [a];
  const o = q.options.find((x) => picked.includes(x.id));
  return o !== undefined && /^[A-Za-z]/.test(o.label) ? o.label : undefined;
}

/** The `link` of a choice node asking question `id`, if any. */
function linkOf(x: unknown, id: string): { q: string; map: string[] } | undefined {
  if (Array.isArray(x)) {
    for (const y of x) {
      const l = linkOf(y, id);
      if (l !== undefined) return l;
    }
    return undefined;
  }
  if (x === null || typeof x !== "object") return undefined;
  const n = x as { choice?: unknown; link?: { q: string; map: string[] } };
  if (n.choice === id && n.link !== undefined) return n.link;
  for (const v of Object.values(x)) {
    const l = linkOf(v, id);
    if (l !== undefined) return l;
  }
  return undefined;
}

/** Suggested answers for questions that can be inferred from case data. */
export function suggestAnswers(t: Template, input: RenderInput): Record<string, Answer> {
  const out: Record<string, Answer> = {};
  for (const q of t.questions ?? []) {
    // A repeated list: suggest the earlier answer (1808).
    if (q.suggestFrom !== undefined) {
      const a = input.answers[q.suggestFrom];
      if (a !== undefined) out[q.id] = Array.isArray(a) ? [...a] : a;
      continue;
    }
    // Wording that follows from the number of copies (Q12) or from which
    // items of a list were picked (2980's "[either]"): only once every
    // question it tests is answered.
    if (q.suggest !== undefined) {
      const s = q.suggest;
      const answered = (a: Answer | undefined): boolean =>
        typeof a === "number" ||
        typeof a === "boolean" ||
        typeof a === "string" ||
        (Array.isArray(a) && a.length > 0);
      if (conditionRefs(s.when).every((r) => answered(input.answers[r.q])))
        out[q.id] = evalCondition(s.when, { answers: input.answers, flags: {} }) ? s.then : s.else;
      continue;
    }
    if (q.type !== "choice" || q.articleFor === undefined) continue;
    const from = (t.questions ?? []).find((x) => x.id === q.articleFor);
    const v = from !== undefined ? chosenWords(from, input, t) : fieldValue(q.articleFor, input);
    if (!v) continue;
    const want = article(v);
    const opt = q.options.find((o) => o.label.toLowerCase() === want);
    if (opt) out[q.id] = opt.id;
  }
  return out;
}
