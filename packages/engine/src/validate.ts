/**
 * Template validation: JSON Schema (structure) plus semantic checks that a
 * schema can't express (references, option counts, derivable pronouns).
 */

import { Ajv2020 } from "ajv/dist/2020.js";
import schema from "../schema/template.schema.json" with { type: "json" };
import { ConditionError, conditionFlags, conditionRefs, parseCondition } from "./condition.ts";
import { theyForm } from "./pronouns.ts";
import { DEFAULT_FLAGS } from "./render.ts";
import type { Block, Inline, InlineNode, Question, Template } from "./types.ts";
import { isElement, isGroup, isNoteItem, toInlines } from "./walk.ts";

export interface ValidationIssue {
  path: string;
  message: string;
}

const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  strictRequired: false,
  allowUnionTypes: true,
});
const validateSchema = ajv.compile(schema);

export function validateTemplate(t: unknown): ValidationIssue[] {
  if (!validateSchema(t)) {
    return (validateSchema.errors ?? []).map((e) => ({
      path: e.instancePath || "/",
      message: `${e.message ?? "invalid"}${e.params ? " " + JSON.stringify(e.params) : ""}`,
    }));
  }
  return semanticIssues(t as unknown as Template);
}

export function semanticIssues(t: Template): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, message: string): void => {
    issues.push({ path, message });
  };
  const questions = new Map<string, Question>();
  (t.questions ?? []).forEach((q, i) => {
    if (questions.has(q.id)) add(`/questions/${i}`, `duplicate question id "${q.id}"`);
    questions.set(q.id, q);
    if (q.type === "choice" && q.articleFor !== undefined) {
      const labels = q.options
        .map((o) => o.label.toLowerCase())
        .sort()
        .join("/");
      if (labels !== "a/an")
        add(`/questions/${i}`, `articleFor needs options labeled "a" and "an"`);
      const follows = (t.questions ?? []).find((x) => x.id === q.articleFor);
      if (follows !== undefined) {
        if (follows.type !== "choice" && follows.type !== "multi")
          add(`/questions/${i}`, `articleFor "${q.articleFor}" must be a choice or multi question`);
      } else if (
        !/^(count|text\.[a-z][a-z0-9_]*|[a-z][a-z0-9_]*\.(name|title|agency))$/.test(q.articleFor)
      ) {
        add(`/questions/${i}`, `articleFor "${q.articleFor}" is not a field path or question`);
      }
    }
    if (q.suggestFrom !== undefined) {
      const from = (t.questions ?? []).find((x) => x.id === q.suggestFrom);
      if (!from) add(`/questions/${i}`, `suggestFrom names unknown question "${q.suggestFrom}"`);
      else if (
        from.type !== q.type ||
        ("options" in from &&
          "options" in q &&
          from.options.map((o) => o.id).join() !== q.options.map((o) => o.id).join())
      )
        add(`/questions/${i}`, `suggestFrom needs a question of the same type and options`);
    }
    if (q.suggest !== undefined) {
      const p = `/questions/${i}/suggest`;
      if (q.suggestFrom !== undefined || ("articleFor" in q && q.articleFor !== undefined))
        add(p, "a question takes one kind of suggestion");
      const ok = (v: boolean | string): boolean =>
        q.type === "boolean"
          ? typeof v === "boolean"
          : q.type === "choice" && q.options.some((o) => o.id === v);
      if (q.type !== "boolean" && q.type !== "choice")
        add(p, "only boolean and choice questions take a suggestion");
      else if (!ok(q.suggest.then) || !ok(q.suggest.else))
        add(
          p,
          `"then" and "else" must be ${q.type === "boolean" ? "true or false" : "option ids"}`,
        );
      try {
        for (const r of conditionRefs(q.suggest.when))
          if ((t.questions ?? []).find((x) => x.id === r.q) === undefined)
            add(p, `a suggestion follows unknown question "${r.q}"`);
          else if (r.q === q.id) add(p, "a suggestion can't follow its own question");
      } catch (e) {
        add(p, e instanceof ConditionError ? e.message : String(e));
      }
    }
    if (q.type === "count") {
      if (q.max !== undefined && q.max < q.min)
        add(`/questions/${i}`, "a count question's max can't be below its min");
      if (q.each !== undefined) add(`/questions/${i}`, "a count question can't be asked per copy");
    }
    if (q.type === "choice" || q.type === "multi") {
      const ids = new Set<string>();
      for (const o of q.options) {
        if (ids.has(o.id)) add(`/questions/${i}`, `duplicate option id "${o.id}"`);
        ids.add(o.id);
      }
    }
  });
  for (const [i, q] of (t.questions ?? []).entries()) {
    if (q.each === undefined) continue;
    if (questions.get(q.each)?.type !== "count")
      add(`/questions/${i}`, `"each" must name a count question, not "${q.each}"`);
  }
  const roles = new Set(["defendant", ...Object.keys(t.people ?? {})]);
  // Repeatable content (ADR 0008): the repeat being walked, if any. A per-copy
  // question or text field may be used only inside its own repeat.
  let scope: string | undefined;
  let here = "/body";
  const usedIds = new Set<string>();
  const used = {
    add(q: string): void {
      usedIds.add(q);
      const each = questions.get(q)?.each;
      if (each !== undefined && each !== scope)
        add(here, `"${q}" is asked for each copy of "${each}", so use it only inside that repeat`);
    },
    has: (q: string): boolean => usedIds.has(q),
  };
  const fieldScopes = new Map<string, Set<string>>();
  const repeats = new Set<string>();
  function checkRepeat(r: { repeat: string }, path: string): boolean {
    here = path;
    if (scope !== undefined) {
      add(path, "repeatable content can't be nested");
      return false;
    }
    used.add(r.repeat);
    const q = questions.get(r.repeat);
    if (q?.type !== "count") add(path, `"${r.repeat}" must be a count question`);
    if (repeats.has(r.repeat)) add(path, `count question "${r.repeat}" already governs a repeat`);
    repeats.add(r.repeat);
    return true;
  }
  function inScope(r: string, f: () => void): void {
    scope = r;
    f();
    scope = undefined;
  }
  const errata = new Map((t.errata ?? []).map((e) => [e.id, e]));
  const anchored = new Set<string>();
  (t.errata ?? []).forEach((e, i) => {
    if ((t.errata ?? []).findIndex((x) => x.id === e.id) !== i)
      add(`/errata/${i}`, `duplicate erratum id "${e.id}"`);
  });
  (t.related ?? []).forEach((r, i) => {
    if (r.id === t.id) add(`/related/${i}`, "an instruction can't be related to itself");
    if (r.terms !== undefined && r.kind !== "definition")
      add(`/related/${i}`, `"terms" belongs on a definition link`);
    if (r.kind === "definition" && !r.terms?.length)
      add(`/related/${i}`, "a definition link names the terms it defines");
    if (r.bench_note !== undefined && r.kind !== "lesser_included")
      add(`/related/${i}`, `"bench_note" belongs on a lesser_included link`);
    if (r.kind === "lesser_included" && r.bench_note === undefined)
      add(`/related/${i}`, "a lesser_included link quotes its Bench Notes entry");
  });

  function checkErratum(id: string, path: string, structural: boolean): void {
    anchored.add(id);
    const e = errata.get(id);
    if (!e) add(path, `unknown erratum "${id}" (declare it under errata)`);
    else if (structural && e.kind !== "structure")
      add(path, `erratum "${id}" marks unbalanced markup, so its kind must be "structure"`);
    else if (e.kind === "title") add(path, `title erratum "${id}" can't be anchored in the body`);
  }

  function checkUnbalanced(u: { unclosed?: string; unopened?: string }, path: string): void {
    if (u.unclosed) checkErratum(u.unclosed, `${path}/unclosed`, true);
    if (u.unopened) checkErratum(u.unopened, `${path}/unopened`, true);
  }

  function checkCondition(src: string, path: string): void {
    try {
      parseCondition(src);
    } catch (e) {
      add(path, e instanceof ConditionError ? e.message : String(e));
      return;
    }
    for (const f of conditionFlags(src)) {
      if (!(f in DEFAULT_FLAGS)) add(path, `unknown flag "@${f}"`);
      if (f === "copy" && scope === undefined)
        add(path, `"@copy" belongs inside repeatable content`);
    }
    here = path;
    for (const r of conditionRefs(src)) {
      used.add(r.q);
      const q = questions.get(r.q);
      if (!q) {
        add(path, `condition refers to unknown question "${r.q}"`);
        continue;
      }
      if (r.kind === "is" && q.type !== "boolean") {
        add(
          path,
          q.type === "count"
            ? `"${r.q}" is a count question; test it with >n`
            : `"${r.q}" is a ${q.type} question; test it with ${q.type === "choice" ? "=" : "~"}option`,
        );
      }
      if (r.kind === "eq" && q.type !== "choice") add(path, `"${r.q}=..." needs a choice question`);
      if (r.kind === "has" && q.type !== "multi") add(path, `"${r.q}~..." needs a multi question`);
      if (r.kind === "count" && q.type !== "multi" && q.type !== "count")
        add(path, `"${r.q}>n" needs a multi or count question`);
      if (
        (r.kind === "eq" || r.kind === "has") &&
        (q.type === "choice" || q.type === "multi") &&
        !q.options.some((o) => o.id === r.v)
      ) {
        add(path, `question "${r.q}" has no option "${r.v}"`);
      }
    }
  }

  function checkAlts(
    b: { alts: string; options: { text: Inline[] | string }[] },
    path: string,
  ): void {
    used.add(b.alts);
    const q = questions.get(b.alts);
    if (!q) add(path, `unknown question "${b.alts}"`);
    else if (q.type !== "multi") add(path, `"${b.alts}" must be a multi question`);
    else if (q.options.length !== b.options.length)
      add(
        path,
        `"${b.alts}" has ${q.options.length} options but there are ${b.options.length} paragraphs`,
      );
    b.options.forEach((o, k) => walkInlines(o.text, `${path}/options/${k}/text`, false));
  }

  function checkRole(role: string, path: string): void {
    if (!roles.has(role)) add(path, `unknown person role "${role}" (declare it under people)`);
  }

  function walkInlines(xs: Inline[] | string, path: string, inAny: boolean): void {
    toInlines(xs).forEach((x, i) => {
      if (typeof x !== "string") walkNode(x, `${path}/${i}`, inAny);
    });
  }

  function walkNode(n: InlineNode, path: string, inAny: boolean): void {
    here = path;
    if ("em" in n) return walkInlines(n.em, `${path}/em`, inAny);
    if ("repeat" in n) {
      if (inAny) add(path, "repeatable content can't be an alternative's option");
      if (checkRepeat(n, path))
        inScope(n.repeat, () =>
          n.copies.forEach((c, k) => walkInlines(c, `${path}/copies/${k}`, inAny)),
        );
      return;
    }
    if ("field" in n) {
      const role = n.field.split(".")[0]!;
      if (n.field !== "count" && role !== "text") checkRole(role, path);
      if (role === "text") {
        const s = fieldScopes.get(n.field) ?? new Set<string>();
        s.add(scope ?? "");
        fieldScopes.set(n.field, s);
      }
      return;
    }
    if ("opt" in n) {
      checkCondition(n.if, `${path}/if`);
      checkUnbalanced(n, path);
      return walkInlines(n.opt, `${path}/opt`, inAny);
    }
    if ("any" in n) {
      checkUnbalanced(n, path);
      if (n.slashMissing) {
        checkErratum(n.slashMissing.erratum, `${path}/slashMissing/erratum`, true);
        if (n.slashMissing.before >= n.options.length)
          add(`${path}/slashMissing`, "slashMissing.before must name a later option");
      }
      if (n.punct !== undefined) {
        used.add(n.punct);
        const pq = questions.get(n.punct);
        if (pq?.type !== "choice" || pq.options.length !== 2)
          add(
            `${path}/punct`,
            `"${n.punct}" must be a choice question with options for "," and ";"`,
          );
      }
      used.add(n.any);
      const q = questions.get(n.any);
      if (!q) add(path, `unknown question "${n.any}"`);
      else if (q.type !== "multi") add(path, `"${n.any}" must be a multi question`);
      else if (q.options.length !== n.options.length) {
        add(
          path,
          `"${n.any}" has ${q.options.length} options but the node has ${n.options.length}`,
        );
      }
      n.options.forEach((o, i) => walkInlines(o, `${path}/options/${i}`, true));
      return;
    }
    if ("options" in n) {
      checkUnbalanced(n, path);
      if (n.options.length < 2 && n.when === undefined)
        add(path, "a one-alternative group must say when it is given (`when`)");
      if (n.options.length < 2 && n.bare)
        add(path, "a one-alternative group is printed in parentheses");
      if (n.link !== undefined) {
        used.add(n.link.q);
        const lq = questions.get(n.link.q);
        if (!lq) add(`${path}/link`, `unknown question "${n.link.q}"`);
        else if (lq.type !== "choice")
          add(`${path}/link`, `"${n.link.q}" must be a choice question`);
        else {
          if (n.link.map.length !== n.options.length)
            add(`${path}/link`, "link map needs one entry per option");
          for (const id of n.link.map)
            if (id !== "" && !lq.options.some((o) => o.id === id))
              add(`${path}/link`, `question "${n.link.q}" has no option "${id}"`);
        }
        if (n.choice === undefined)
          add(`${path}/link`, "a linked choice still needs its own question");
      }
      if (n.choice !== undefined) {
        used.add(n.choice);
        const q = questions.get(n.choice);
        if (!q) add(path, `unknown question "${n.choice}"`);
        else if (q.type !== "choice") add(path, `"${n.choice}" must be a choice question`);
        else if (q.options.length !== n.options.length) {
          add(
            path,
            `"${n.choice}" has ${q.options.length} options but the node has ${n.options.length}`,
          );
        }
      } else if (n.when !== undefined) {
        if (n.when.length !== n.options.length) add(path, `"when" needs one condition per option`);
        n.when.forEach((c, i) => checkCondition(c, `${path}/when/${i}`));
      }
      n.options.forEach((o, i) => {
        // An alternative made only of drafter notes renders nothing (1700's
        // "<insert other statutory target>" is a blank: use noBlank).
        const xs = toInlines(o);
        if (xs.length && xs.every((x) => typeof x === "object" && "note" in x))
          add(
            `${path}/options/${i}`,
            "an alternative made only of a note renders nothing; use a field with noBlank",
          );
        walkInlines(o, `${path}/options/${i}`, inAny);
      });
      return;
    }
    if ("sep" in n) {
      if (!inAny) add(path, `[${n.sep}] connector must be inside an "any" node`);
      if (n.punct !== undefined) {
        used.add(n.punct);
        const pq = questions.get(n.punct);
        if (n.sep === "(and/or)") {
          if (pq?.type !== "choice" || pq.options.map((o) => o.label).join() !== "and,or")
            add(
              `${path}/punct`,
              `"${n.punct}" must be a choice question with options "and" and "or"`,
            );
        } else if (n.sep !== "(,/;)")
          add(`${path}/punct`, `only a "(,/;)" or "(and/or)" connector picks its separator`);
        else if (pq?.type !== "choice" || pq.options.length !== 2)
          add(
            `${path}/punct`,
            `"${n.punct}" must be a choice question with options for "," and ";"`,
          );
      }
      return;
    }
    if ("pronoun" in n) {
      checkRole(n.pronoun, path);
      if (n.follows !== undefined) {
        used.add(n.follows.q);
        const fq = questions.get(n.follows.q);
        if (fq?.type !== "choice")
          add(`${path}/follows`, `"${n.follows.q}" must be a choice question`);
        else if (fq.options.length !== n.follows.roles.length)
          add(`${path}/follows`, "follows needs one role per option");
        n.follows.roles.forEach((r) => checkRole(r, `${path}/follows`));
      }
      if (n.pluralIf !== undefined) checkCondition(n.pluralIf, `${path}/pluralIf`);
      if (theyForm(n.forms) === undefined)
        add(path, `can't derive a they-form for (${n.forms.join("/")})`);
      return;
    }
    if ("agree" in n) {
      if (n.onlyIf !== undefined) checkCondition(n.onlyIf, `${path}/onlyIf`);
      if (n.pluralIf !== undefined) checkCondition(n.pluralIf, `${path}/pluralIf`);
      return checkRole(n.agree, path);
    }
    if ("note" in n) {
      for (const g of n.governs ?? [])
        if (!questions.has(g)) add(path, `note governs unknown question "${g}"`);
      return;
    }
    if ("erratum" in n) {
      checkErratum(n.erratum, path, n.printed !== undefined);
      if (n.if !== undefined) checkCondition(n.if, `${path}/if`);
      return;
    }
  }

  function walkBlocks(bs: Block[], path: string): void {
    bs.forEach((b, i) => {
      const p = `${path}/${i}`;
      here = p;
      if (typeof b === "string" || Array.isArray(b)) return walkInlines(b, p, false);
      if ("repeat" in b) {
        if (checkRepeat(b, p)) inScope(b.repeat, () => walkBlocks(b.copies, `${p}/copies`));
        return;
      }
      if ("p" in b) return walkInlines(b.p, `${p}/p`, false);
      if ("bullet" in b) return walkInlines(b.bullet, `${p}/bullet`, false);
      if ("note" in b) {
        for (const g of b.governs ?? [])
          if (!questions.has(g)) add(p, `note governs unknown question "${g}"`);
        return;
      }
      if ("opt" in b) {
        checkCondition(b.if, `${p}/if`);
        checkUnbalanced(b, p);
        return walkBlocks(b.opt, `${p}/opt`);
      }
      if ("alts" in b) {
        checkAlts(b, p);
        return;
      }
      if ("elements" in b) {
        b.elements.forEach((it, j) => {
          const ep = `${p}/elements/${j}`;
          here = ep;
          if ("repeat" in it) {
            if (checkRepeat(it, ep))
              inScope(it.repeat, () => walkBlocks([{ elements: it.copies }], `${ep}/copies`));
            return;
          }
          if (isNoteItem(it)) {
            for (const g of it.governs ?? [])
              if (!questions.has(g)) add(ep, `note governs unknown question "${g}"`);
          } else if (isElement(it)) {
            if (it.if !== undefined) checkCondition(it.if, `${ep}/if`);
            checkUnbalanced(it, ep);
            if (it.andOutside && (it.if === undefined || it.and === undefined))
              add(ep, "andOutside needs an optional element with a conjunction");
            if (it.strayOpen) checkErratum(it.strayOpen, `${ep}/strayOpen`, true);
            if (it.andUnclosed) {
              checkErratum(it.andUnclosed, `${ep}/andUnclosed`, true);
              if (!it.and?.startsWith("[") || !it.and.endsWith("]"))
                add(ep, "andUnclosed needs a bracketed conjunction");
            }
            if (it.strayClose) checkErratum(it.strayClose, `${ep}/strayClose`, true);
            if (it.strayClose && it.label !== "with-and")
              add(ep, "strayClose applies only to a number printed with the conjunction");
            if (it.paras) checkAlts(it.paras, `${ep}/paras`);
            if (it.continuation) {
              const c = it.continuation;
              used.add(c.alt);
              const q = questions.get(c.alt);
              if (!q) add(`${ep}/continuation`, `unknown question "${c.alt}"`);
              else if (q.type !== "choice")
                add(`${ep}/continuation`, `"${c.alt}" must be a choice question`);
              else if (q.options.length !== c.options.length)
                add(
                  `${ep}/continuation`,
                  `"${c.alt}" has ${q.options.length} options but the element has ${c.options.length}`,
                );
              c.options.forEach((o, k) =>
                walkInlines(o.text, `${ep}/continuation/options/${k}/text`, false),
              );
            }
            if (it.span !== undefined) {
              if (it.if === undefined) add(ep, "an element sharing a bracket must be optional");
              const prev = b.elements.slice(0, j).reverse().find(isElement);
              const open = prev?.span === "start" || prev?.span === "middle";
              if (it.span === "start" && open) add(ep, "a shared bracket starts inside another");
              if (it.span !== "start" && (!open || prev?.if !== it.if))
                add(ep, "a shared bracket continues from an element with the same condition");
            }
            {
              const prev = b.elements.slice(0, j).reverse().find(isElement);
              if ((prev?.span === "start" || prev?.span === "middle") && it.span === undefined)
                add(ep, "a shared bracket must end before an element outside it");
            }
            if (it.label === "outside" && it.if === undefined)
              add(ep, `a number printed outside the brackets needs an optional element`);
            if (it.label === "with-and" && it.and === undefined)
              add(ep, `a number printed with the conjunction needs a conjunction`);
            if (it.label !== undefined && it.andOutside)
              add(ep, "label and andOutside can't be combined");
            if (it.note !== undefined && it.and === undefined)
              add(ep, "an element's note follows its conjunction; use a separate note item");
            if (it.if === undefined && (it.unclosed || it.unopened))
              add(ep, "only an optional (bracketed) element can have unbalanced brackets");
            walkInlines(it.text, `${ep}/text`, false);
          } else if (isGroup(it)) {
            used.add(it.alt);
            const q = questions.get(it.alt);
            if (!q) add(ep, `unknown question "${it.alt}"`);
            else if (q.type !== "choice" && q.type !== "multi")
              add(ep, `"${it.alt}" must be a choice or multi question`);
            else if (q.options.length !== it.options.length) {
              add(
                ep,
                `"${it.alt}" has ${q.options.length} options but the group has ${it.options.length}`,
              );
            }
            // Unbracketed alternatives may be given together with nothing
            // between them when a note allows it (2917: "give both 1A and 1B").
            if (q?.type === "multi" && it.or === undefined && !it.bare)
              add(ep, `a multi-choice group needs an "or" conjunction`);
            if (it.if !== undefined) checkCondition(it.if, `${ep}/if`);
            if (it.when !== undefined) checkCondition(it.when, `${ep}/when`);
            checkUnbalanced(it, ep);
            if (it.andOutside && (it.if === undefined || it.and === undefined))
              add(ep, "andOutside needs an optional group with a conjunction");
            if (it.if === undefined && (it.unclosed || it.unopened))
              add(ep, "only an optional (bracketed) group can have unbalanced brackets");
            it.options.forEach((o, k) => checkUnbalanced(o, `${ep}/options/${k}`));
            it.options.forEach((o, k) =>
              o.elements.forEach((e, m) => {
                if (e.if !== undefined || e.andOutside || (m === 0 && e.and !== undefined)) {
                  add(
                    `${ep}/options/${k}/elements/${m}`,
                    "elements in a group can't be optional, and only a later part of an alternative can have a conjunction",
                  );
                }
                if (e.strayOpen)
                  checkErratum(e.strayOpen, `${ep}/options/${k}/elements/${m}/strayOpen`, true);
                walkInlines(e.text, `${ep}/options/${k}/elements/${m}/text`, false);
              }),
            );
          }
        });
      }
    });
  }

  walkBlocks(t.body, "/body");
  (t.errata ?? []).forEach((e, i) => {
    if (e.kind !== "title" && !anchored.has(e.id))
      add(`/errata/${i}`, `erratum "${e.id}" is never anchored in the body`);
  });
  for (const q of questions.keys()) {
    if (!used.has(q)) add("/questions", `question "${q}" is never used`);
  }
  for (const [f, scopes] of fieldScopes) {
    const inRepeat = [...scopes].filter((s) => s !== "");
    if (inRepeat.length && scopes.size > 1)
      add(
        "/body",
        `field "${f}" is filled in for each copy of "${inRepeat[0]}", so use it only there`,
      );
  }
  return issues;
}
