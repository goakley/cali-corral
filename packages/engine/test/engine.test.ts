/** Unit tests for the engine, independent of the corpus. Fictional data only. */
import { describe, expect, it } from "vitest";
import { ConditionError, evalCondition, parseCondition } from "../src/condition.ts";
import { theyForm } from "../src/pronouns.ts";
import { render, toPlainText } from "../src/render.ts";
import { renderSource } from "../src/source.ts";
import type { Block, Question, RenderInput, Template } from "../src/types.ts";
import { validateTemplate } from "../src/validate.ts";

const SHA = "0".repeat(64);

function tpl(body: Block[], questions: Question[] = [], people: Template["people"] = {}): Template {
  return {
    schema: 1,
    id: "999",
    title: "Test",
    source: { file: "x", release: "x", revision_line: "x", body_sha256: SHA },
    review: "machine-checked",
    people,
    questions,
    body,
  };
}

const bool = (id: string): Question => ({ id, type: "boolean" });
const choiceQ = (id: string, ...ids: string[]): Question => ({
  id,
  type: "choice",
  options: ids.map((x) => ({ id: x, label: x })),
});
const multiQ = (id: string, ...ids: string[]): Question => ({
  id,
  type: "multi",
  options: ids.map((x) => ({ id: x, label: x })),
});

function jury(t: Template, input: Partial<RenderInput>): string {
  return toPlainText(render(t, { answers: {}, people: {}, ...input }));
}

describe("conditions", () => {
  const ctx = (answers: Record<string, boolean | string | string[]>) => ({
    answers,
    flags: { multiple_defendants: false },
  });
  it("evaluates booleans, choices, multis, counts and flags", () => {
    expect(evalCondition("a & !b", ctx({ a: true, b: false }))).toBe(true);
    expect(evalCondition("k=x | k=y", ctx({ k: "y" }))).toBe(true);
    expect(evalCondition("m~p", ctx({ m: ["p", "q"] }))).toBe(true);
    expect(evalCondition("m>1", ctx({ m: ["p", "q"] }))).toBe(true);
    expect(evalCondition("m>1", ctx({ m: ["p"] }))).toBe(false);
    expect(evalCondition("!(a | b)", ctx({}))).toBe(true);
    expect(evalCondition("@multiple_defendants", ctx({}))).toBe(false);
  });
  it("never gives a repeat placeholder in v1 (@repeat is false)", () => {
    const t = tpl([
      {
        elements: [
          { n: "1", text: "A violation of X", end: "(;/.)" },
          {
            n: "2",
            text: [{ note: "Repeat for each prior conviction alleged" }],
            end: ".",
            and: "AND",
            if: "@repeat",
          },
        ],
      },
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. A violation of X(;/.)",
      "[AND",
      "2. <Repeat for each prior conviction alleged>.]",
    ]);
    expect(jury(t, {})).toBe("1. A violation of X.");
  });
  it("continues numbering after a nested sub-list (2045)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            { n: "2", text: "Two", end: ":", and: "AND" },
          ],
        },
        {
          elements: [
            { n: "A", text: "Sub a", end: ";" },
            { n: "B", text: "Sub b", end: "(;/.)", and: "[AND]" },
          ],
          style: "upper",
        },
        {
          elements: [
            { n: "3", text: "Three", end: ".", and: "[AND]", if: "three", andOutside: true },
          ],
          continues: true,
        },
      ],
      [bool("three")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. One;",
      "AND",
      "2. Two:",
      "A. Sub a;",
      "[AND]",
      "B. Sub b(;/.)",
      "[AND]",
      "[3. Three.]",
    ]);
    expect(jury(t, { answers: { three: true } })).toBe(
      "1. One;\n\nAND\n\n2. Two:\n\nA. Sub a;\n\nAND\n\nB. Sub b;\n\nAND\n\n3. Three.",
    );
    expect(jury(t, { answers: { three: false } })).toBe(
      "1. One;\n\nAND\n\n2. Two:\n\nA. Sub a;\n\nAND\n\nB. Sub b.",
    );
  });
  it("keeps printed letters in a lettered list even when earlier items are left out (2044)", () => {
    const t = tpl(
      [
        {
          elements: [
            {
              alt: "acts",
              or: "[OR]",
              sequential: true,
              options: [
                { elements: [{ n: "A", text: "Aa", end: "(;/.)" }] },
                {
                  elements: [
                    { n: "B(1)", text: "Bb one", end: ";" },
                    { n: "B(2)", text: "Bb two", end: "(./;)", and: "AND" },
                  ],
                },
              ],
            },
          ],
          style: "upper",
        },
      ],
      [multiQ("acts", "a", "b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "[A. Aa(;/.)]",
      "[OR]",
      "[B(1). Bb one;",
      "AND",
      "B(2). Bb two(./;)]",
    ]);
    expect(jury(t, { answers: { acts: ["b"] } })).toBe("B(1). Bb one;\n\nAND\n\nB(2). Bb two.");
    expect(jury(t, { answers: { acts: ["a", "b"] } })).toBe(
      "A. Aa;\n\nOR\n\nB(1). Bb one;\n\nAND\n\nB(2). Bb two.",
    );
  });
  it('works out a letter printed as a choice of letters, "(A/B)" (1804)', () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "A", text: "Aa", end: "(;/.)", if: "a" },
            { n: "(A/B)", text: "Bb", end: "(;/.)", and: "[OR]", if: "b", andOutside: true },
            { n: "C", text: "Cc", end: ".", and: "[OR]", if: "c", andOutside: true },
          ],
          style: "upper",
        },
      ],
      [bool("a"), bool("b"), bool("c")],
    );
    expect(jury(t, { answers: { a: false, b: true, c: true } })).toBe("A. Bb;\n\nOR\n\nC. Cc.");
    expect(jury(t, { answers: { a: true, b: true, c: false } })).toBe("A. Aa;\n\nOR\n\nB. Bb.");
  });
  it("renders a bullet sub-list as elements and resumes the lettered list (2140)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "(a)", text: "Stop", end: ";" },
            { n: "(b)", text: "Give information", end: ":" },
          ],
          style: "alpha",
        },
        {
          elements: [
            { n: "•", text: "Name", end: ";" },
            { n: "•", text: "Plate", end: "(;/.)", and: "[AND]" },
            { n: "•", text: "Owner", end: "(;/.)", and: "[AND]", if: "owner" },
          ],
          style: "bullet",
        },
        {
          elements: [
            { n: "(c)", text: "Show license", end: ".", and: "[AND]", if: "c", andOutside: true },
          ],
          style: "alpha",
          continues: true,
        },
      ],
      [bool("owner"), bool("c")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "(a) Stop;",
      "(b) Give information:",
      "• Name;",
      "[AND]",
      "• Plate(;/.)",
      "[[AND]",
      "• Owner(;/.)]",
      "[AND]",
      "[(c) Show license.]",
    ]);
    expect(jury(t, { answers: { owner: false, c: true } })).toBe(
      "(a) Stop;\n\n(b) Give information:\n\n• Name;\n\nAND\n\n• Plate;\n\nAND\n\n(c) Show license.",
    );
    expect(jury(t, { answers: { owner: true, c: false } })).toBe(
      "(a) Stop;\n\n(b) Give information:\n\n• Name;\n\n• Plate;\n\nAND\n\n• Owner.",
    );
  });
  it("continues a list that ended inside an optional block (450)", () => {
    const t = tpl(
      [
        {
          opt: [
            {
              elements: [
                { n: "1", text: "One", end: ";" },
                { n: "2", text: "Two", end: "(;/.)", and: "[AND]" },
              ],
            },
          ],
          if: "b",
        },
        {
          elements: [{ n: "3", text: "Three", end: ".", and: "AND", if: "b & three" }],
          continues: true,
        },
      ],
      [bool("b"), bool("three")],
    );
    expect(jury(t, { answers: { b: true, three: true } })).toBe(
      "1. One;\n\n2. Two;\n\nAND\n\n3. Three.",
    );
    expect(jury(t, { answers: { b: true, three: false } })).toBe("1. One;\n\nAND\n\n2. Two.");
  });
  it("continues a list in an optional block that opens on it (2748)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            { n: "2", text: "Two", end: "(;/.)", and: "[AND]" },
          ],
        },
        { note: "Give elements 3 and 4 if …" },
        {
          opt: [
            {
              continues: true,
              elements: [
                {
                  alt: "three",
                  bare: true,
                  options: [
                    { elements: [{ n: "3A", text: "Aa", end: ";" }] },
                    { elements: [{ n: "3B", text: "Bb", end: ";" }] },
                  ],
                },
                { n: "4", text: "Four", end: ".", and: "AND" },
              ],
            },
          ],
          if: "more",
        },
      ],
      [bool("more"), choiceQ("three", "a", "b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. One;",
      "[AND]",
      "2. Two(;/.)",
      "<Give elements 3 and 4 if …>",
      "[3A. Aa;",
      "3B. Bb;",
      "AND",
      "4. Four.]",
    ]);
    expect(jury(t, { answers: { more: true, three: "b" } })).toBe(
      "1. One;\n\n2. Two;\n\n3. Bb;\n\nAND\n\n4. Four.",
    );
    expect(jury(t, { answers: { more: false } })).toBe("1. One;\n\nAND\n\n2. Two.");
  });
  it("gives a group only when its bracketless `when` holds (2181)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            {
              alt: "three",
              or: "[OR]",
              when: "charged",
              options: [
                { elements: [{ n: "2A", text: "Aa", end: ";" }] },
                { elements: [{ n: "2B", text: "Bb", end: ";" }] },
              ],
            },
            { n: "[2/3]", text: "Last", end: ".", and: "AND" },
          ],
        },
      ],
      [bool("charged"), multiQ("three", "a", "b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. One;",
      "[2A. Aa;]",
      "[OR]",
      "[2B. Bb;]",
      "AND",
      "[2/3]. Last.",
    ]);
    expect(jury(t, { answers: { charged: false } })).toBe("1. One;\n\nAND\n\n2. Last.");
    expect(jury(t, { answers: { charged: true, three: ["a", "b"] } })).toBe(
      "1. One;\n\n2A. Aa;\n\nOR\n\n2B. Bb;\n\nAND\n\n3. Last.",
    );
  });
  it("keeps a paragraph finishing the list's sentence lowercase (2220)", () => {
    const t = tpl([
      "If the People prove that:",
      {
        elements: [
          { n: "1", text: "One", end: ";" },
          { n: "2", text: "Two", end: ";", and: "AND" },
        ],
        plain: true,
      },
      { p: "then you may conclude so.", keepCase: true },
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(jury(t, {})).toBe(
      "If the People prove that:\n\n1. One;\n\nAND\n\n2. Two;\n\nthen you may conclude so.",
    );
  });
  it("joins an optional block that opens mid-paragraph (2330)", () => {
    const t = tpl(
      [
        "Lead sentence.",
        {
          opt: [
            "Thus, if:",
            {
              elements: [
                { n: "1", text: "One", end: ";" },
                { n: "2", text: "Two", end: ".", and: "AND" },
              ],
            },
          ],
          if: "thus",
          joined: true,
        },
      ],
      [bool("thus")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["Lead sentence. [Thus, if:", "1. One;", "AND", "2. Two.]"]);
    expect(jury(t, { answers: { thus: true } })).toBe(
      "Lead sentence. Thus, if:\n\n1. One;\n\nAND\n\n2. Two.",
    );
    expect(jury(t, { answers: { thus: false } })).toBe("Lead sentence.");
  });
  it("prints a number outside its alternative's bracket in a bare group (2432)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            {
              alt: "five",
              or: "[OR]",
              bare: true,
              and: "AND",
              options: [
                {
                  note: "A. First",
                  elements: [{ n: "2A", text: "Aa", end: "(;/.)", label: "outside" }],
                },
                {
                  note: "B. Second",
                  elements: [{ n: "2B", text: "Bb", end: ".", label: "outside" }],
                },
              ],
            },
          ],
        },
      ],
      [multiQ("five", "a", "b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. One;",
      "AND",
      "<A. First>",
      "2A. [Aa(;/.)]",
      "[OR]",
      "<B. Second>",
      "2B. [Bb.]",
    ]);
    expect(jury(t, { answers: { five: ["b"] } })).toBe("1. One;\n\nAND\n\n2. Bb.");
  });
  it('reproduces a closing bracket printed after a space, "2. ][" (2441)', () => {
    const t = {
      ...tpl(
        [
          {
            elements: [
              { n: "1", text: "One", end: "(;/.)", if: "one", label: "outside" as const },
              {
                n: "2",
                text: "Two",
                end: ".",
                and: "OR",
                if: "two",
                label: "with-and" as const,
                strayClose: "e1",
              },
            ],
          },
        ],
        [bool("one"), bool("two")],
      ),
      errata: [{ id: "e1", kind: "structure" as const, note: "x", status: "confirmed" as const }],
    };
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["1. [One(;/.)]", "[OR", "2. ][Two.]"]);
    expect(jury(t, { answers: { one: true, two: true } })).toBe("1. One;\n\nOR\n\n2. Two.");
  });
  it("computes ends with a built-in conjunction printed after the bracket (2572, 2578)", () => {
    const t = tpl(
      [
        "He was",
        {
          alts: "place",
          keepCase: true,
          options: [
            { text: "on a street", end: "(; [or]/.)", endOutside: true },
            { text: "in a hall", end: "(; [or]/.)", endOutside: true },
            { text: "on a train", end: "(; or/.)", endOutside: true },
            { text: "near a public place", end: ".", endOutside: true },
          ],
        },
      ],
      [multiQ("place", "a", "b", "c", "d")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "He was",
      "[on a street](; [or]/.)",
      "[in a hall](; [or]/.)",
      "[on a train](; or/.)",
      "[near a public place].",
    ]);
    expect(jury(t, { answers: { place: ["a", "b", "d"] } })).toBe(
      "He was\n\non a street;\n\nin a hall; or\n\nnear a public place.",
    );
    expect(jury(t, { answers: { place: ["c", "d"] } })).toBe(
      "He was\n\non a train; or\n\nnear a public place.",
    );
    expect(jury(t, { answers: { place: ["b"] } })).toBe("He was\n\nin a hall.");
  });
  it('computes a "(./;)" end printed after the bracket (2840)', () => {
    const t = tpl(
      [
        "Decide whether:",
        {
          alts: "purpose",
          or: "[OR]",
          options: [
            { text: "The defendant acted with intent", end: "(./;)", endOutside: true },
            { text: "The defendant made no mistake", end: "." },
          ],
        },
      ],
      [multiQ("purpose", "a", "b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "Decide whether:",
      "[The defendant acted with intent](./;)",
      "[OR]",
      "[The defendant made no mistake.]",
    ]);
    expect(jury(t, { answers: { purpose: ["a", "b"] } })).toBe(
      "Decide whether:\n\nThe defendant acted with intent;\n\nOR\n\nThe defendant made no mistake.",
    );
    expect(jury(t, { answers: { purpose: ["a"] } })).toBe(
      "Decide whether:\n\nThe defendant acted with intent.",
    );
  });
  it("gives unbracketed alternatives together with nothing between them (2917)", () => {
    const t = tpl(
      [
        {
          elements: [
            {
              alt: "one",
              bare: true,
              options: [
                { elements: [{ n: "1A", text: "Lingered", end: ";" }] },
                { elements: [{ n: "1B", text: "Remained", end: ";" }] },
              ],
            },
            { n: "2", text: "Two", end: ".", and: "AND" },
          ],
        },
      ],
      [multiQ("one", "a", "b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["1A. Lingered;", "1B. Remained;", "AND", "2. Two."]);
    expect(jury(t, { answers: { one: ["a", "b"] } })).toBe(
      "1A. Lingered;\n\n1B. Remained;\n\nAND\n\n2. Two.",
    );
    expect(jury(t, { answers: { one: ["b"] } })).toBe("1. Remained;\n\nAND\n\n2. Two.");
  });
  it('reads "[; or/.]" printed after the bracket as "(; or/.)" (2952)', () => {
    const t = tpl(
      [
        "Not guilty if:",
        {
          alts: "defense",
          options: [
            { text: "Sam was trespassing", end: "[; or/.]", endOutside: true },
            { text: "Sam provoked the dog", end: "[; or/.]", endOutside: true },
            { text: "The dog was working", end: "." },
          ],
        },
      ],
      [multiQ("defense", "a", "b", "c")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "Not guilty if:",
      "[Sam was trespassing][; or/.]",
      "[Sam provoked the dog][; or/.]",
      "[The dog was working.]",
    ]);
    expect(jury(t, { answers: { defense: ["a", "c"] } })).toBe(
      "Not guilty if:\n\nSam was trespassing; or\n\nThe dog was working.",
    );
    expect(jury(t, { answers: { defense: ["b"] } })).toBe(
      "Not guilty if:\n\nSam provoked the dog.",
    );
  });
  it('shows "AND [EITHER]" as AND EITHER only before more than one alternative (3102)', () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            {
              alt: "two",
              or: "[OR]",
              and: "AND [EITHER]",
              options: [
                { elements: [{ n: "2[A]", text: "Aa", end: "(;/.)" }] },
                { elements: [{ n: "2[B]", text: "Bb", end: "." }] },
              ],
            },
          ],
        },
      ],
      [multiQ("two", "a", "b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. One;",
      "AND [EITHER]",
      "[2[A]. Aa(;/.)]",
      "[OR]",
      "[2[B]. Bb.]",
    ]);
    expect(jury(t, { answers: { two: ["a", "b"] } })).toBe(
      "1. One;\n\nAND EITHER\n\n2A. Aa;\n\nOR\n\n2B. Bb.",
    );
    expect(jury(t, { answers: { two: ["b"] } })).toBe("1. One;\n\nAND\n\n2. Bb.");
  });
  it('treats "[or ]" with the space inside the bracket as a series connector (1704, 3225)', () => {
    const t = tpl(
      [
        [
          "He ",
          {
            any: "act",
            options: [
              ["struck", { sep: "," }],
              [{ sep: "or " }, "stabbed", { sep: "," }],
              [{ sep: "or " }, "hit"],
            ],
          },
          ".",
        ],
      ],
      [multiQ("act", "a", "b", "c")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["He (struck[,]/[or ]stabbed[,]/[or ]hit)."]);
    expect(jury(t, { answers: { act: ["a", "b", "c"] } })).toBe("He struck, stabbed, or hit.");
    expect(jury(t, { answers: { act: ["a", "c"] } })).toBe("He struck or hit.");
  });
  it("finishes an element's lead-in with alternative paragraphs (3218)", () => {
    const t = tpl(
      [
        {
          elements: [
            {
              n: "1",
              text: "In the crime, the defendant",
              end: "",
              paras: {
                alts: "how",
                or: "[OR]",
                keepCase: true,
                options: [
                  { note: "alone", text: "sold property", end: ";" },
                  { note: "in concert", text: "acted with another person", end: ";" },
                ],
              },
            },
            { n: "2", text: "Two", end: ".", and: "AND" },
          ],
        },
      ],
      [multiQ("how", "a", "b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. In the crime, the defendant",
      "<alone>",
      "[sold property;]",
      "[OR]",
      "<in concert>",
      "[acted with another person;]",
      "AND",
      "2. Two.",
    ]);
    expect(jury(t, { answers: { how: ["b"] } })).toBe(
      "1. In the crime, the defendant\n\nacted with another person;\n\nAND\n\n2. Two.",
    );
  });
  it('computes "(;/.) [or]" as ";", "; or" before the last, "." last (3456)', () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "Was violent", end: "(;/.) [or]", if: "a" },
            { n: "2", text: "Made a threat", end: "(;/.) [or]", if: "b" },
            { n: "3", text: "Caused damage", end: "(;/.) [or]", if: "c" },
            { n: "4", text: "Did not follow the plan", end: ".", if: "d" },
          ],
        },
      ],
      [bool("a"), bool("b"), bool("c"), bool("d")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "[1. Was violent(;/.) [or]]",
      "[2. Made a threat(;/.) [or]]",
      "[3. Caused damage(;/.) [or]]",
      "[4. Did not follow the plan.]",
    ]);
    expect(jury(t, { answers: { a: true, b: true, c: true, d: false } })).toBe(
      "1. Was violent;\n\n2. Made a threat; or\n\n3. Caused damage.",
    );
    expect(jury(t, { answers: { a: false, b: true, c: false, d: true } })).toBe(
      "1. Made a threat; or\n\n2. Did not follow the plan.",
    );
  });
  it('labels "(2A/1)" as 2A after an unlettered element, else by number (2623)', () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: "(;/.)", if: "one" },
            { n: "(2A/1)", text: "Aa", end: "(;/.)", if: "a" },
            { n: "(2B/2)", text: "Bb", end: ".", if: "b" },
          ],
        },
      ],
      [bool("one"), bool("a"), bool("b")],
    );
    expect(jury(t, { answers: { one: true, a: true, b: true } })).toBe(
      "1. One;\n\n2A. Aa;\n\n2B. Bb.",
    );
    expect(jury(t, { answers: { one: false, a: true, b: true } })).toBe("1. Aa;\n\n2. Bb.");
  });
  it("rejects malformed expressions", () => {
    expect(() => parseCondition("a &")).toThrow(ConditionError);
    expect(() => parseCondition("a b")).toThrow(ConditionError);
    expect(() => parseCondition("m>x")).toThrow(ConditionError);
  });
});

describe("source mode", () => {
  it("re-emits official markup", () => {
    const t = tpl(
      [
        [
          "A ",
          { opt: "b", if: "q" },
          " ",
          { choice: "c", options: ["x", "y"] },
          " ",
          { field: "text.f", hint: "insert f" },
          " ",
          { em: "term" },
          " ",
          { pronoun: "defendant", forms: ["he", "she"] },
          { note: "drafter note" },
        ],
        { note: "Give the next paragraph when…" },
        { opt: ["Para one.", "Para two."], if: "q" },
        { bullet: [{ opt: "Bullet?", if: "q" }] },
      ],
      [bool("q"), choiceQ("c", "x", "y")],
    );
    expect(renderSource(t)).toEqual([
      "A [b] (x/y) ______ <insert f> *term* (he/she)<drafter note>",
      "<Give the next paragraph when…>",
      "[Para one.",
      "Para two.]",
      "• [Bullet?]",
    ]);
  });

  it("prints elements with their printed numbers, ends and conjunctions", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            { n: "2", and: "[AND]", text: "Two", end: "(;/.)" },
            { note: "Give element 3 when…" },
            { n: "3", if: "q", and: "AND", text: "Three", end: "." },
          ],
        },
      ],
      [bool("q")],
    );
    expect(renderSource(t)).toEqual([
      "1. One;",
      "[AND]",
      "2. Two(;/.)",
      "<Give element 3 when…>",
      "[AND",
      "3. Three.]",
    ]);
  });
});

describe("jury mode", () => {
  it("drops omitted options and cleans spacing", () => {
    const t = tpl(
      [
        [
          "The defendant is charged ",
          { opt: ["in Count ", { field: "count" }], if: "q" },
          " with theft.",
        ],
      ],
      [bool("q")],
    );
    expect(jury(t, { answers: { q: false } })).toBe("The defendant is charged with theft.");
    expect(jury(t, { answers: { q: true }, count: "3" })).toBe(
      "The defendant is charged in Count 3 with theft.",
    );
  });

  it("numbers elements and places AND before the last included element", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            { n: "2", and: "[AND]", text: "Two", end: "(;/.)" },
            { n: "3", if: "q", and: "AND", text: "Three", end: "." },
          ],
        },
      ],
      [bool("q")],
    );
    expect(jury(t, { answers: { q: false } })).toBe("1. One;\n\nAND\n\n2. Two.");
    expect(jury(t, { answers: { q: true } })).toBe("1. One;\n\n2. Two;\n\nAND\n\n3. Three.");
  });

  it("renders element groups with re-based labels and OR", () => {
    const t = tpl(
      [
        {
          elements: [
            {
              alt: "g",
              or: "[OR]",
              options: [
                { note: "Alt A", elements: [{ n: "1A", text: "Ay", end: ";" }] },
                {
                  note: "Alt B",
                  elements: [
                    { n: "1Bi", text: "Bee one, and", end: "" },
                    { n: "1Bii", text: "Bee two", end: ";" },
                  ],
                },
              ],
            },
            { n: "2", and: "AND", text: "Last", end: "." },
          ],
        },
      ],
      [multiQ("g", "a", "b")],
    );
    expect(renderSource(t)).toEqual([
      "<Alt A>",
      "[1A. Ay;]",
      "[OR]",
      "<Alt B>",
      "[1Bi. Bee one, and",
      "1Bii. Bee two;]",
      "AND",
      "2. Last.",
    ]);
    expect(jury(t, { answers: { g: ["b"] } })).toBe(
      "1. Bee one, and\n\n2. Bee two;\n\nAND\n\n3. Last.",
    );
    expect(jury(t, { answers: { g: ["a", "b"] } })).toBe(
      "1A. Ay;\n\nOR\n\n1Bi. Bee one, and\n\n1Bii. Bee two;\n\nAND\n\n2. Last.",
    );
  });

  it("applies series connectors to whichever items are selected", () => {
    const t = tpl(
      [
        [
          "Terms ",
          {
            any: "m",
            options: [
              ["alpha", { sep: "," }],
              ["beta", { sep: "," }],
              [{ sep: "and" }, " gamma"],
            ],
          },
          ".",
        ],
        ["Either ", { any: "n", options: ["x", "y", [{ sep: "or" }, " z"]] }, "."],
      ],
      [multiQ("m", "a", "b", "c"), multiQ("n", "x", "y", "z")],
    );
    const r = (m: string[], n: string[]) => jury(t, { answers: { m, n } }).split("\n\n");
    expect(r(["a"], ["x"])).toEqual(["Terms alpha.", "Either x."]);
    expect(r(["a", "b"], ["x", "y"])).toEqual(["Terms alpha and beta.", "Either x or y."]);
    expect(r(["a", "b", "c"], ["x", "y", "z"])).toEqual([
      "Terms alpha, beta, and gamma.",
      "Either x or y or z.",
    ]);
  });

  it("computes choices from conditions, rendering nothing when none holds", () => {
    const t = tpl(
      [
        [
          "age ",
          { when: ["!s", "s"], options: [".", ","] },
          " ",
          { opt: "or status", if: "s" },
          " ",
          { when: ["s"], options: ["."] },
        ],
      ],
      [bool("s")],
    );
    expect(jury(t, { answers: { s: false } })).toBe("Age.");
    expect(jury(t, { answers: { s: true } })).toBe("Age, or status.");
  });

  it("binds pronouns, including they/them with agreement", () => {
    const t = tpl([
      [
        { pronoun: "defendant", forms: ["he", "she"] },
        " ",
        { agree: "defendant", sg: "was", pl: "were" },
        " sure of ",
        { pronoun: "defendant", forms: ["himself", "herself"] },
        ".",
      ],
    ]);
    const say = (p: "he" | "she" | "they") => jury(t, { people: { defendant: { pronouns: p } } });
    expect(say("he")).toBe("He was sure of himself.");
    expect(say("she")).toBe("She was sure of herself.");
    expect(say("they")).toBe("They were sure of themselves.");
  });

  it("keeps the space before numbers that start with a period", () => {
    const t = tpl(
      [["a ", { choice: "w", options: ["rifle", ".50 BMG rifle"] }, "."]],
      [choiceQ("w", "r", "bmg")],
    );
    expect(jury(t, { answers: { w: "bmg" } })).toBe("A .50 BMG rifle.");
  });

  it("reports unanswered questions and missing fields instead of guessing", () => {
    const t = tpl(
      [["X ", { choice: "c", options: ["a", "b"] }, " ", { field: "officer.name" }, "."]],
      [choiceQ("c", "a", "b")],
      { officer: { label: "Officer" } },
    );
    const r = render(t, { answers: {}, people: {} });
    expect(r.unanswered).toEqual(["c"]);
    expect(r.missingFields).toEqual(["officer.name"]);
    expect(toPlainText(r)).toBe("X (a/b) ______.");
  });

  it("tags runs with their origin in annotated mode only", () => {
    const t = tpl([["X ", { opt: "y", if: "q" }]], [bool("q")]);
    const input = { answers: { q: true }, people: {} };
    expect(render(t, input, "annotated").blocks[0]!.runs).toEqual([
      { text: "X " },
      { text: "y", origin: { question: "q" } },
    ]);
    expect(render(t, input, "jury").blocks[0]!.runs).toEqual([{ text: "X y" }]);
  });
});

describe("pronouns", () => {
  it("derives they-forms and keeps capitalization", () => {
    expect(theyForm(["his", "her"])).toBe("their");
    expect(theyForm(["His", "Her"])).toBe("Their");
    expect(theyForm(["he", "she", "they"])).toBe("they");
    expect(theyForm(["patrolman", "patrolwoman"])).toBeUndefined();
  });
});

describe("validation", () => {
  it("accepts a well-formed template", () => {
    expect(validateTemplate(tpl([["X ", { opt: "y", if: "q" }]], [bool("q")]))).toEqual([]);
  });
  it("catches semantic errors", () => {
    const issues = validateTemplate(
      tpl(
        [
          [
            { opt: "y", if: "nope" },
            { choice: "c", options: ["a", "b", "c"] },
            { pronoun: "ghost", forms: ["he", "she"] },
            { sep: "or" },
          ],
        ],
        [choiceQ("c", "a", "b"), bool("unused")],
      ),
    ).map((i) => i.message);
    expect(issues).toEqual(
      expect.arrayContaining([
        'condition refers to unknown question "nope"',
        '"c" has 2 options but the node has 3',
        'unknown person role "ghost" (declare it under people)',
        '[or] connector must be inside an "any" node',
        'question "unused" is never used',
      ]),
    );
  });
  it("catches schema errors", () => {
    expect(validateTemplate({ schema: 1, id: "x" }).length).toBeGreaterThan(0);
  });
});

describe("errata", () => {
  const structure = (id: string): NonNullable<Template["errata"]>[number] => ({
    id,
    kind: "structure",
    note: "Closing bracket missing in the official text.",
    status: "confirmed",
  });

  it("leaves out a missing closer in source mode but renders a well-formed tree", () => {
    const t = tpl(
      [["The defendant ", { opt: "willfully", if: "w", unclosed: "e1" }, " acted."]],
      [bool("w")],
    );
    t.errata = [structure("e1")];
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["The defendant [willfully acted."]);
    const r = render(t, { answers: { w: true }, people: {} });
    expect(toPlainText(r)).toBe("The defendant willfully acted.");
    expect(r.errata).toEqual(["e1"]);
    // Omitted optional text: the erratum no longer applies to the output.
    expect(render(t, { answers: { w: false }, people: {} }).errata).toEqual([]);
  });

  it("leaves out a missing opener on an optional block and an optional element", () => {
    const t = tpl(
      [
        { opt: ["First.", "Second."], if: "a", unopened: "e1" },
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            { n: "2", text: "Two", end: "(;/.)", if: "b", and: "AND", unclosed: "e2" },
          ],
        },
      ],
      [bool("a"), bool("b")],
    );
    t.errata = [structure("e1"), structure("e2")];
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["First.", "Second.]", "1. One;", "[AND", "2. Two(;/.)"]);
  });

  it("anchors a suspected typo without changing jury text, and reports it on its block", () => {
    const t = tpl([
      "Nothing here.",
      [
        "the crime of ",
        { field: "text.felony", hint: "insert name of felony" },
        { erratum: "e1" },
        "created a risk",
      ],
    ]);
    t.errata = [
      { id: "e1", kind: "spacing", note: "No space before “created”.", status: "confirmed" },
    ];
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)[1]).toBe("the crime of ______ <insert name of felony>created a risk");
    const r = render(t, { answers: {}, people: {}, text: { felony: "robbery" } });
    expect(toPlainText(r)).toBe("Nothing here.\n\nThe crime of robberycreated a risk");
    expect(r.blocks.map((b) => b.errata)).toEqual([undefined, ["e1"]]);
    expect(r.errata).toEqual(["e1"]);
    // Annotated mode carries no empty marker runs.
    const a = render(t, { answers: {}, people: {}, text: { felony: "robbery" } }, "annotated");
    expect(a.blocks[1]!.runs.every((x) => x.text !== "")).toBe(true);
  });

  it("prints stray markup in source mode only", () => {
    const t = tpl([["The defendant acted.", { erratum: "e1", printed: "]" }]]);
    t.errata = [structure("e1")];
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["The defendant acted.]"]);
    expect(jury(t, {})).toBe("The defendant acted.");
  });

  it("always reports title errata", () => {
    const t = tpl(["Text."]);
    t.errata = [{ id: "e1", kind: "title", note: "TOC says “Material”.", status: "confirmed" }];
    expect(validateTemplate(t)).toEqual([]);
    expect(render(t, { answers: {}, people: {} }).errata).toEqual(["e1"]);
  });

  it("shows a list-end erratum only when the flaw reaches the jury text (840, 890)", () => {
    const punct = (id: string): NonNullable<Template["errata"]>[number] => ({
      id,
      kind: "punctuation",
      note: "n",
      status: "confirmed",
    });
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: ["One", { erratum: "e1", position: "last" }], end: ";" },
            { n: "2", text: ["Two", { erratum: "e2", position: "not-last" }], end: "." },
            { n: "3", text: "Three", end: ".", if: "c", and: "[AND]" },
          ],
        },
      ],
      [bool("c")],
    );
    t.errata = [punct("e1"), punct("e2")];
    expect(validateTemplate(t)).toEqual([]);
    // Element 3 given: element 2's printed "." is followed by another element.
    let r = render(t, { answers: { c: true }, people: {} });
    expect(r.errata).toEqual(["e2"]);
    expect(r.blocks.map((b) => b.errata)).toEqual([undefined, ["e2"], undefined, undefined]);
    // Element 3 left out: element 2 ends the list, so its "." is right.
    r = render(t, { answers: { c: false }, people: {} });
    expect(r.errata).toEqual([]);
  });

  it("applies the position to alternative paragraphs and group alternatives (1500, 2997)", () => {
    const t = tpl(
      [
        {
          elements: [
            {
              alt: "g",
              options: [
                {
                  elements: [
                    { n: "1A", text: ["A", { erratum: "e1", position: "last" }], end: ";" },
                  ],
                },
                { elements: [{ n: "1B", text: "B", end: "(;/.)" }] },
              ],
              or: "[OR]",
            },
          ],
        },
      ],
      [multiQ("g", "a", "b")],
    );
    t.errata = [{ id: "e1", kind: "punctuation", note: "n", status: "confirmed" }];
    expect(validateTemplate(t)).toEqual([]);
    expect(render(t, { answers: { g: ["a"] }, people: {} }).errata).toEqual(["e1"]);
    expect(render(t, { answers: { g: ["a", "b"] }, people: {} }).errata).toEqual([]);
  });

  it("shows a conditional erratum only when its condition holds (640)", () => {
    const t = tpl(
      [
        [
          "not guilty of first degree murder",
          ", ",
          { erratum: "e1", if: "!more" },
          { opt: "and of second degree murder", if: "more" },
          ".",
        ],
      ],
      [bool("more")],
    );
    t.errata = [{ id: "e1", kind: "punctuation", note: "n", status: "confirmed" }];
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "not guilty of first degree murder, [and of second degree murder].",
    ]);
    const omitted = render(t, { answers: { more: false }, people: {} });
    expect(toPlainText(omitted)).toBe("Not guilty of first degree murder,.");
    expect(omitted.errata).toEqual(["e1"]);
    expect(render(t, { answers: { more: true }, people: {} }).errata).toEqual([]);
  });

  it("never shows an internal erratum (markup misprints that clear in jury text)", () => {
    const t = tpl(
      [["The defendant ", { opt: "willfully", if: "w", unclosed: "e1" }, " acted."]],
      [bool("w")],
    );
    t.errata = [{ ...structure("e1"), audience: "internal" }];
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["The defendant [willfully acted."]);
    const r = render(t, { answers: { w: true }, people: {} }, "annotated");
    expect(r.errata).toEqual([]);
    expect(r.blocks.every((b) => b.errata === undefined)).toBe(true);
  });

  it("prints a conjunction whose bracket never closes (1144: “[AND” / “6. …”)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "5", text: "Five", end: ";" },
            { n: "6", text: "Six", end: "(;/.)", and: "[AND]", andUnclosed: "e1" },
            { n: "7", text: "Seven", end: ".", and: "AND", if: "s" },
          ],
        },
      ],
      [bool("s")],
    );
    t.errata = [structure("e1")];
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["5. Five;", "[AND", "6. Six(;/.)", "[AND", "7. Seven.]"]);
    expect(jury(t, { answers: { s: false } })).toBe("1. Five;\n\nAND\n\n2. Six.");
    expect(jury(t, { answers: { s: true } })).toBe("1. Five;\n\n2. Six;\n\nAND\n\n3. Seven.");
    t.body = [{ elements: [{ n: "1", text: "One", end: ".", and: "AND", andUnclosed: "e1" }] }];
    expect(validateTemplate(t).map((i) => i.message)).toContain(
      "andUnclosed needs a bracketed conjunction",
    );
  });

  it("prints punctuation that goes with a drafter note in source mode only (1500)", () => {
    const t = tpl([
      [
        "Convicted on ",
        { field: "text.date", hint: "insert date" },
        ". ",
        { note: "Repeat for each conviction", after: "." },
      ],
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "Convicted on ______ <insert date>. <Repeat for each conviction>.",
    ]);
    expect(jury(t, { text: { date: "May 1" } })).toBe("Convicted on May 1.");
  });

  it("rejects unknown, unanchored, duplicate and mis-kinded errata", () => {
    const t = tpl(
      [
        [
          { opt: "x", if: "a", unclosed: "e1" },
          { erratum: "nope" },
          { erratum: "e2", printed: "]" },
        ],
      ],
      [bool("a")],
    );
    t.errata = [
      { id: "e1", kind: "spacing", note: "n", status: "proposed" },
      { id: "e2", kind: "wording", note: "n", status: "proposed" },
      { id: "e3", kind: "wording", note: "n", status: "proposed" },
      { id: "e3", kind: "title", note: "n", status: "proposed" },
    ];
    const msgs = validateTemplate(t).map((i) => i.message);
    expect(msgs).toContain(`erratum "e1" marks unbalanced markup, so its kind must be "structure"`);
    expect(msgs).toContain(`unknown erratum "nope" (declare it under errata)`);
    expect(msgs).toContain(`erratum "e2" marks unbalanced markup, so its kind must be "structure"`);
    expect(msgs).toContain(`duplicate erratum id "e3"`);
    expect(msgs).toContain(`erratum "e3" is never anchored in the body`);
  });

  it("rejects unbalanced markup on a required element and non-markup stray text", () => {
    const t = tpl([{ elements: [{ n: "1", text: "One", end: ".", unclosed: "e1" }] }]);
    t.errata = [structure("e1")];
    expect(validateTemplate(t).map((i) => i.message)).toContain(
      "only an optional (bracketed) element can have unbalanced brackets",
    );
    const u = tpl([[{ erratum: "e1", printed: "oops" }]]);
    u.errata = [structure("e1")];
    expect(validateTemplate(u).length).toBeGreaterThan(0);
  });
});

describe("related links", () => {
  it("accepts reference, definition and lesser_included links", () => {
    const t = tpl(["Text."]);
    t.related = [
      { id: "2670", kind: "reference", reason: "lawful performance" },
      { id: "2241", kind: "definition", terms: ["driver", "driving"] },
      {
        id: "875",
        kind: "lesser_included",
        bench_note: "• Assault With a Deadly Weapon. Pen. Code, § 245.",
      },
      { id: "100" },
    ];
    expect(validateTemplate(t)).toEqual([]);
  });

  it("rejects links missing their kind-specific fields or pointing at themselves", () => {
    const t = tpl(["Text."]);
    t.related = [
      { id: "2241", kind: "definition" },
      { id: "875", kind: "lesser_included" },
      { id: "100", kind: "reference", terms: ["x"], bench_note: "y" },
      { id: "999" },
    ];
    const msgs = validateTemplate(t).map((i) => i.message);
    expect(msgs).toEqual([
      "a definition link names the terms it defines",
      "a lesser_included link quotes its Bench Notes entry",
      `"terms" belongs on a definition link`,
      `"bench_note" belongs on a lesser_included link`,
      "an instruction can't be related to itself",
    ]);
  });
});

describe("conjunction printed outside an optional element", () => {
  it("prints [AND] on its own line before the element's brackets and renders like [AND]", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            { n: "2", text: "Two", end: ";" },
            { n: "3", text: "Three", end: ".", if: "c", and: "[AND]", andOutside: true },
          ],
        },
      ],
      [bool("c")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["1. One;", "2. Two;", "[AND]", "[3. Three.]"]);
    expect(jury(t, { answers: { c: true } })).toBe("1. One;\n\n2. Two;\n\nAND\n\n3. Three.");
    expect(jury(t, { answers: { c: false } })).toBe("1. One;\n\n2. Two.");
  });

  it("rejects andOutside on a required element", () => {
    const t = tpl([
      { elements: [{ n: "1", text: "One", end: ".", and: "AND", andOutside: true }] },
    ]);
    expect(validateTemplate(t).map((i) => i.message)).toContain(
      "andOutside needs an optional element with a conjunction",
    );
  });
});

describe("alternative groups with conjunctions and conditions", () => {
  const group = (extra: object) => ({
    alt: "g",
    options: [
      { note: "Alternative 2A—first", elements: [{ n: "2", text: "Two A", end: "(;/.)" }] },
      { note: "Alternative 2B—second", elements: [{ n: "2", text: "Two B", end: "(;/.)" }] },
    ],
    ...extra,
  });

  it("prints a conjunction before a group and ends the list with it when it is last", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            group({ and: "[AND]" }),
            { n: "3", text: "Three", end: "(;/.)", if: "c", and: "AND" },
          ],
        },
      ],
      [choiceQ("g", "a", "b"), bool("c")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. One;",
      "[AND]",
      "<Alternative 2A—first>",
      "[2. Two A(;/.)]",
      "<Alternative 2B—second>",
      "[2. Two B(;/.)]",
      "[AND",
      "3. Three(;/.)]",
    ]);
    expect(jury(t, { answers: { g: "b", c: false } })).toBe("1. One;\n\nAND\n\n2. Two B.");
    expect(jury(t, { answers: { g: "a", c: true } })).toBe(
      "1. One;\n\n2. Two A;\n\nAND\n\n3. Three.",
    );
  });

  it("brackets an optional group together with its conjunction", () => {
    const t = tpl(
      [{ elements: [{ n: "1", text: "One", end: "(;/.)" }, group({ and: "AND", if: "o" })] }],
      [choiceQ("g", "a", "b"), bool("o")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. One(;/.)",
      "[AND",
      "<Alternative 2A—first>",
      "[2. Two A(;/.)]",
      "<Alternative 2B—second>",
      "[2. Two B(;/.)]]",
    ]);
    expect(jury(t, { answers: { g: "a", o: false } })).toBe("1. One.");
    expect(jury(t, { answers: { g: "a", o: true } })).toBe("1. One;\n\nAND\n\n2. Two A.");
  });
});

describe("linked questions", () => {
  const t = tpl(
    [
      ["Assault with ", { choice: "weapon", options: ["force", "a knife", "a gun"] }, "."],
      [
        "Used ",
        {
          choice: "weapon_1a",
          link: { q: "weapon", map: ["knife", "gun"] },
          options: ["a knife", "a gun"],
        },
        ".",
      ],
    ],
    [choiceQ("weapon", "force", "knife", "gun"), choiceQ("weapon_1a", "knife", "gun")],
  );

  it("takes the answer from the linked question when it maps, without asking", () => {
    expect(validateTemplate(t)).toEqual([]);
    const r = render(t, { answers: { weapon: "gun" }, people: {} });
    expect(toPlainText(r)).toBe("Assault with a gun.\n\nUsed a gun.");
    expect(r.relevant).not.toContain("weapon_1a");
    expect(r.unanswered).toEqual([]);
  });

  it("asks its own question when the linked answer doesn't map", () => {
    const r = render(t, { answers: { weapon: "force" }, people: {} });
    expect(r.unanswered).toEqual(["weapon_1a"]);
    expect(jury(t, { answers: { weapon: "force", weapon_1a: "knife" } })).toBe(
      "Assault with force.\n\nUsed a knife.",
    );
  });

  it("validates the map", () => {
    const u = tpl(
      [[{ choice: "b", link: { q: "a", map: ["x", "nope"] }, options: ["1", "2", "3"] }]],
      [choiceQ("a", "x", "y"), choiceQ("b", "p", "q", "r")],
    );
    const msgs = validateTemplate(u).map((i) => i.message);
    expect(msgs).toContain("link map needs one entry per option");
    expect(msgs).toContain(`question "a" has no option "nope"`);
  });
});

describe("commas around omitted optional text", () => {
  const t = tpl(
    [["Of the crime, ", { opt: "or of the allegation", if: "a" }, ", that person acted."]],
    [bool("a")],
  );
  it("drops the second comma when the optional text between them is left out", () => {
    expect(jury(t, { answers: { a: false } })).toBe("Of the crime, that person acted.");
    expect(jury(t, { answers: { a: true } })).toBe(
      "Of the crime, or of the allegation, that person acted.",
    );
  });
  it("keeps a doubled comma that CALCRIM prints itself", () => {
    expect(jury(tpl(["Odd,, but printed."]), {})).toBe("Odd,, but printed.");
  });
});

describe("plain lists with a printed conjunction", () => {
  it("keeps the printed punctuation and shows the conjunction between included items", () => {
    const t = tpl([
      {
        plain: true,
        elements: [
          { n: "1", text: "Notify everyone.", end: "" },
          { n: "2", text: "Try to prevent it.", end: "", and: "AND" },
        ],
      },
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(jury(t, {})).toBe("1. Notify everyone.\n\nAND\n\n2. Try to prevent it.");
  });
});

describe("capital-letter lists", () => {
  it("numbers with A., B. and keeps the printed conjunction", () => {
    const t = tpl([
      {
        style: "upper",
        elements: [
          { n: "A", text: "Knew it", end: ";" },
          { n: "B", text: "Intended it", end: ".", and: "AND" },
        ],
      },
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["A. Knew it;", "AND", "B. Intended it."]);
    expect(jury(t, {})).toBe("A. Knew it;\n\nAND\n\nB. Intended it.");
  });
});

describe("element numbers printed outside, in brackets, or with the conjunction (rule 11)", () => {
  it("560: '1. [first;]' / '[AND' / '2.] second' keeps a number on the remaining item", () => {
    const t = tpl(
      [
        "A provocative act is an act:",
        {
          elements: [
            { n: "1", label: "outside", if: "a", text: "That goes beyond", end: ";" },
            {
              n: "2",
              label: "with-and",
              and: "AND",
              text: "Whose consequences are dangerous",
              end: ".",
            },
          ],
        },
      ],
      [bool("a")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "A provocative act is an act:",
      "1. [That goes beyond;]",
      "[AND",
      "2.] Whose consequences are dangerous.",
    ]);
    expect(jury(t, { answers: { a: true } })).toBe(
      "A provocative act is an act:\n\n1. That goes beyond;\n\nAND\n\n2. Whose consequences are dangerous.",
    );
    expect(jury(t, { answers: { a: false } })).toBe(
      "A provocative act is an act:\n\n1. Whose consequences are dangerous.",
    );
  });

  it("1001: '[1.] [A(;/.)]' / '[OR]' / '[(1/2).] [B.]' numbers a single alternative too", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", label: "bracketed", if: "a", text: "Alternative A", end: "(;/.)" },
            {
              n: "(1/2)",
              label: "bracketed",
              if: "b",
              and: "[OR]",
              text: "Alternative B",
              end: ".",
            },
          ],
        },
      ],
      [bool("a"), bool("b")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "[1.] [Alternative A(;/.)]",
      "[OR]",
      "[(1/2).] [Alternative B.]",
    ]);
    expect(jury(t, { answers: { a: false, b: true } })).toBe("1. Alternative B.");
    expect(jury(t, { answers: { a: true, b: true } })).toBe(
      "1. Alternative A;\n\nOR\n\n2. Alternative B.",
    );
  });

  it("540B: alternatives given together are numbered in sequence (here 2A/2B, then 3A/3B)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "4", text: "Four", end: ";" },
            {
              alt: "theory",
              or: "OR",
              sequential: true,
              options: [
                {
                  elements: [
                    { n: "5A", text: "Intended to kill", end: ";" },
                    { n: "5B", and: "AND", text: "Aided", end: "(./;)" },
                  ],
                },
                {
                  elements: [
                    { n: "(5A/6A)", text: "Major participant", end: ";" },
                    { n: "(5B/6B)", and: "AND", text: "Reckless", end: "(./;)" },
                  ],
                },
              ],
            },
          ],
        },
      ],
      [multiQ("theory", "kill", "major")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "4. Four;",
      "[5A. Intended to kill;",
      "AND",
      "5B. Aided(./;)]",
      "OR",
      "[(5A/6A). Major participant;",
      "AND",
      "(5B/6B). Reckless(./;)]",
    ]);
    expect(jury(t, { answers: { theory: ["major"] } })).toBe(
      "1. Four;\n\n2A. Major participant;\n\nAND\n\n2B. Reckless.",
    );
    expect(jury(t, { answers: { theory: ["kill", "major"] } })).toBe(
      "1. Four;\n\n2A. Intended to kill;\n\nAND\n\n2B. Aided;\n\nOR\n\n3A. Major participant;\n\nAND\n\n3B. Reckless.",
    );
  });
});

describe("prefixed nested lists", () => {
  it("numbers B1., B2. under item B (507)", () => {
    const t = tpl([
      {
        prefix: "B",
        elements: [
          { n: "B1", text: "Fleeing", end: ";" },
          { n: "B2", and: "AND", text: "Dangerous", end: "." },
        ],
      },
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["B1. Fleeing;", "AND", "B2. Dangerous."]);
    expect(jury(t, {})).toBe("B1. Fleeing;\n\nAND\n\nB2. Dangerous.");
  });
});

describe("possessive blanks", () => {
  it("prints ______’s <hint> in source and the name plus ’s in jury text", () => {
    const t = tpl(
      [
        [
          "",
          { field: "decedent.name", hint: "insert name of decedent", possessive: "’s" },
          " death",
        ],
      ],
      [],
      { decedent: { label: "Decedent", uses: ["name"] } },
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["______’s <insert name of decedent> death"]);
    expect(jury(t, { people: { decedent: { name: "Pat Doe" } } })).toBe("Pat Doe’s death");
  });
});

describe("paragraphs that start with a list label", () => {
  it("keeps '(a)' lowercase and capitalizes the first word after it", () => {
    const t = tpl([["(a) ", { opt: "the", if: "x" }, " circumstances of the crime"]], [bool("x")]);
    expect(jury(t, { answers: { x: true } })).toBe("(a) The circumstances of the crime");
    expect(jury(t, { answers: { x: false } })).toBe("(a) Circumstances of the crime");
  });
});

describe("one bracket around several optional elements", () => {
  it("prints [ on the first and ] on the last, and numbers on from the list", () => {
    const t = tpl(
      [
        {
          plain: true,
          elements: [
            { n: "1", text: "First.", end: "" },
            { note: "Give the following if …" },
            { n: "2", text: "Second.", end: "", if: "s", span: "start" },
            { n: "3", text: "Third.", end: "", if: "s", span: "end" },
          ],
        },
      ],
      [bool("s")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. First.",
      "<Give the following if …>",
      "[2. Second.",
      "3. Third.]",
    ]);
    expect(jury(t, { answers: { s: true } })).toBe("1. First.\n\n2. Second.\n\n3. Third.");
    expect(jury(t, { answers: { s: false } })).toBe("1. First.");
  });
});

describe("alternatives that finish an element's sentence", () => {
  it("prints them as bracketed paragraphs and joins the chosen one in jury text", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: ";" },
            {
              n: "2",
              and: "AND",
              text: "The defendant accomplished it by",
              end: "",
              continuation: {
                alt: "how",
                options: [
                  { note: "Alternative 2A—force", text: "force." },
                  { note: "Alternative 2B—threats", text: "threats." },
                ],
              },
            },
          ],
        },
      ],
      [choiceQ("how", "force", "threats")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "1. One;",
      "AND",
      "2. The defendant accomplished it by",
      "<Alternative 2A—force>",
      "[force.]",
      "<Alternative 2B—threats>",
      "[threats.]",
    ]);
    expect(jury(t, { answers: { how: "threats" } })).toBe(
      "1. One;\n\nAND\n\n2. The defendant accomplished it by threats.",
    );
  });
});

describe("the (;/) ending", () => {
  it("gives ';' before another element and nothing when last, as printed", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: "(;/)" },
            { n: "2", text: "Two", end: ".", if: "b", and: "AND" },
          ],
        },
      ],
      [bool("b")],
    );
    expect(jury(t, { answers: { b: true } })).toBe("1. One;\n\nAND\n\n2. Two.");
    expect(jury(t, { answers: { b: false } })).toBe("1. One");
  });
});

describe("unbracketed alternative groups, bulleted alternatives, chosen separators", () => {
  it("prints alternatives without brackets and numbers the chosen one (1304)", () => {
    const t = tpl(
      [
        {
          elements: [
            {
              alt: "where",
              bare: true,
              options: [
                {
                  note: "Alternative A—Private Property",
                  elements: [{ n: "1", text: "On private property", end: "." }],
                },
                {
                  note: "Alternative B—School Grounds",
                  elements: [{ n: "1", text: "On school grounds", end: "." }],
                },
              ],
            },
          ],
        },
      ],
      [choiceQ("where", "private", "school")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "<Alternative A—Private Property>",
      "1. On private property.",
      "<Alternative B—School Grounds>",
      "1. On school grounds.",
    ]);
    expect(jury(t, { answers: { where: "school" } })).toBe("1. On school grounds.");
  });

  it("prints bulleted alternative paragraphs with [OR] and computes their ends (1403)", () => {
    const t = tpl(
      [
        {
          alts: "why",
          or: "[OR]",
          bulleted: true,
          options: [
            { text: "Intent", end: "(;/.)" },
            { text: "Motive", end: "." },
          ],
        },
      ],
      [multiQ("why", "intent", "motive")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["• [Intent(;/.)]", "[OR]", "• [Motive.]"]);
    expect(jury(t, { answers: { why: ["intent", "motive"] } })).toBe(
      "• Intent;\n\nOR\n\n• Motive.",
    );
  });

  it("uses the chosen separator for [(,/;)] connectors (1353)", () => {
    const t = tpl(
      [
        [
          "Systems: ",
          {
            any: "sys",
            punct: "sep",
            options: [
              ["a", { sep: "(,/;)" }],
              ["b", { sep: "(,/;)" }],
              [{ sep: "or" }, " c"],
            ],
          },
          ".",
        ],
      ],
      [multiQ("sys", "a", "b", "c"), choiceQ("sep", "comma", "semicolon")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["Systems: (a[(,/;)]/b[(,/;)]/[or] c)."]);
    expect(jury(t, { answers: { sys: ["a", "b", "c"], sep: "semicolon" } })).toBe(
      "Systems: a; b; or c.",
    );
    expect(jury(t, { answers: { sys: ["a", "c"], sep: "comma" } })).toBe("Systems: a or c.");
  });
});

describe("the (;/,) ending", () => {
  it("gives ';' before another element and ',' when last, as printed (1700)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: "One", end: "(;/,)" },
            { n: "2", text: "Two", end: ".", if: "b", and: "AND" },
          ],
        },
      ],
      [bool("b")],
    );
    expect(jury(t, { answers: { b: true } })).toBe("1. One;\n\nAND\n\n2. Two.");
    expect(jury(t, { answers: { b: false } })).toBe("1. One,");
  });
});

describe("note-only alternatives", () => {
  it("are rejected, because they render nothing", () => {
    const t = tpl(
      [["Entered ", { choice: "x", options: ["a building", [{ note: "insert other target" }]] }]],
      [choiceQ("x", "b", "o")],
    );
    expect(validateTemplate(t).map((i) => i.message)).toContain(
      "an alternative made only of a note renders nothing; use a field with noBlank",
    );
  });
});

describe("per-gap separators and connectors inside an option's bracket (1142)", () => {
  const t = tpl(
    [
      [
        {
          any: "kinds",
          options: [
            [
              { opt: ["a book"], if: "kinds~a" },
              { sep: "(,/;)", punct: "gap1" },
            ],
            [
              { sep: "or" },
              " ",
              { opt: ["a statue"], if: "kinds~b" },
              { sep: "(,/;)", punct: "gap2" },
            ],
            [{ opt: [{ sep: "or", printed: "or" }, " any other article"], if: "kinds~c" }],
          ],
        },
        ".",
      ],
    ],
    [
      multiQ("kinds", "a", "b", "c"),
      choiceQ("gap1", "comma", "semi"),
      choiceQ("gap2", "comma", "semi"),
    ],
  );

  it("validates and prints the connector inside the bracket in source mode", () => {
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "([a book][(,/;)]/[or] [a statue][(,/;)]/[or any other article]).",
    ]);
  });

  it("picks each gap's separator from its own question", () => {
    expect(jury(t, { answers: { kinds: ["a", "b", "c"], gap1: "semi", gap2: "comma" } })).toBe(
      "A book; a statue, or any other article.",
    );
    expect(jury(t, { answers: { kinds: ["a", "b", "c"], gap1: "comma", gap2: "semi" } })).toBe(
      "A book, a statue; or any other article.",
    );
  });

  it("uses a gap's separator with two items too, and asks only gaps in use", () => {
    expect(jury(t, { answers: { kinds: ["a", "c"], gap1: "semi" } })).toBe(
      "A book; or any other article.",
    );
    const r = render(t, { answers: { kinds: ["b", "c"] }, people: {} });
    expect(r.unanswered).toEqual(["gap2"]);
    const one = render(t, { answers: { kinds: ["c"] }, people: {} });
    expect(toPlainText(one)).toBe("Any other article.");
    expect(one.unanswered).toEqual([]);
  });

  it("rejects a per-gap question on a connector other than (,/;)", () => {
    const bad = tpl(
      [
        [
          {
            any: "k",
            options: [
              ["a", { sep: ",", punct: "g" }],
              [{ sep: "or" }, " b"],
            ],
          },
        ],
      ],
      [multiQ("k", "a", "b"), choiceQ("g", "comma", "semi")],
    );
    expect(validateTemplate(bad).map((i) => i.message)).toContain(
      'only a "(,/;)" or "(and/or)" connector picks its separator',
    );
  });
});

describe("a chosen conjunction: [(and/or)] connectors (1551)", () => {
  const t = tpl(
    [
      [
        "Convicted of ",
        {
          any: "k",
          options: [["arson"], [{ sep: "(and/or)", punct: "ao" }, " causing a fire"]],
        },
        ".",
      ],
    ],
    [multiQ("k", "a", "b"), choiceQ("ao", "and", "or")],
  );

  it("validates and round-trips the printed connector", () => {
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["Convicted of (arson/[(and/or)] causing a fire)."]);
  });

  it("joins the items with the chosen word, and asks only when both are given", () => {
    const r = (answers: Record<string, string | string[]>) => render(t, { answers, people: {} });
    expect(toPlainText(r({ k: ["a", "b"], ao: "or" }))).toBe(
      "Convicted of arson or causing a fire.",
    );
    expect(toPlainText(r({ k: ["a", "b"], ao: "and" }))).toBe(
      "Convicted of arson and causing a fire.",
    );
    expect(toPlainText(r({ k: ["b"] }))).toBe("Convicted of causing a fire.");
    expect(r({ k: ["b"] }).unanswered).toEqual([]);
    expect(r({ k: ["a", "b"] }).unanswered).toEqual(["ao"]);
  });

  it("needs a choice question with options “and” and “or”", () => {
    const bad = tpl(t.body, [multiQ("k", "a", "b"), choiceQ("ao", "comma", "semi")]);
    expect(validateTemplate(bad).map((i) => i.message)).toContain(
      '"ao" must be a choice question with options "and" and "or"',
    );
  });
});

describe("a pronoun that follows a chosen person (601)", () => {
  const t = tpl(
    [
      [
        { choice: "who", options: [["The defendant"], [{ field: "principal.name" }]] },
        " acted if ",
        {
          pronoun: "defendant",
          forms: ["he", "she"],
          follows: { q: "who", roles: ["defendant", "principal"] },
        },
        " intended to.",
      ],
    ],
    [choiceQ("who", "d", "p")],
    { principal: { label: "Principal", uses: ["name"] } },
  );
  const people = {
    defendant: { pronouns: "he" as const },
    principal: { name: "Pat Example", pronouns: "she" as const },
  };

  it("validates", () => {
    expect(validateTemplate(t)).toEqual([]);
  });

  it("uses the pronoun of whoever was chosen", () => {
    expect(toPlainText(render(t, { answers: { who: "d" }, people }))).toBe(
      "The defendant acted if he intended to.",
    );
    expect(toPlainText(render(t, { answers: { who: "p" }, people }))).toBe(
      "Pat Example acted if she intended to.",
    );
  });

  it("names a role for every option", () => {
    const bad = tpl(
      [
        [
          {
            pronoun: "defendant",
            forms: ["he", "she"],
            follows: { q: "who", roles: ["defendant", "defendant", "defendant"] },
          },
        ],
      ],
      [choiceQ("who", "d", "p")],
    );
    expect(validateTemplate(bad).map((i) => i.message)).toContain(
      "follows needs one role per option",
    );
  });
});

describe("notes and hints printed without angle brackets (1808)", () => {
  it("prints an italic heading verbatim in source mode and never in jury text", () => {
    const t = tpl([
      { note: "Alternative A—stole", printed: "*Alternative A—stole*" },
      "The defendant stole.",
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["*Alternative A—stole*", "The defendant stole."]);
    expect(jury(t, {})).toBe("The defendant stole.");
  });

  it("prints a blank's italic hint after it in source mode only", () => {
    const t = tpl([
      [
        "In Counts ",
        { field: "text.counts", hint: "list counts", printedHint: ", *list counts*" },
        ", you must decide.",
      ],
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["In Counts ______, *list counts*, you must decide."]);
    expect(jury(t, { text: { counts: "2 and 3" } })).toBe("In Counts 2 and 3, you must decide.");
  });
});

describe("a list printed without one of its slashes (1808)", () => {
  const t = tpl(
    [
      [
        "To ",
        {
          any: "acts",
          slashMissing: { before: 2, erratum: "e1" },
          options: [
            ["sell", { sep: "," }],
            [{ sep: "or" }, " exchange", { sep: "," }],
            [" ", { sep: "or" }, " return"],
          ],
        },
        " it.",
      ],
    ],
    [multiQ("acts", "sell", "exchange", "return")],
  );
  t.errata = [
    { id: "e1", kind: "structure", note: "n", status: "confirmed", audience: "internal" },
  ];

  it("prints the list as published and reads it as three options", () => {
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["To (sell[,]/[or] exchange[,] [or] return) it."]);
    expect(jury(t, { answers: { acts: ["sell", "return"] } })).toBe("To sell or return it.");
    expect(jury(t, { answers: { acts: ["sell", "exchange", "return"] } })).toBe(
      "To sell, exchange, or return it.",
    );
  });

  it("needs a structure erratum", () => {
    const bad = structuredClone(t);
    bad.errata = [{ id: "e1", kind: "punctuation", note: "n", status: "confirmed" }];
    expect(
      validateTemplate(bad)
        .map((i) => i.message)
        .join(),
    ).toContain('kind must be "structure"');
  });
});

describe("repeatable content (ADR 0008)", () => {
  const priors: Question = { id: "priors", type: "count", min: 1, prompt: "How many?" };
  const entered: Question = { id: "entered", type: "boolean", each: "priors" };
  // 2125's shape: one printed element, then the "[AND <Repeat …>.]" placeholder.
  const list = tpl(
    [
      "The People allege that the defendant has been convicted of:",
      {
        elements: [
          {
            repeat: "priors",
            and: "[AND]",
            copies: [
              {
                n: "1",
                label: "bracketed",
                end: "(;/.)",
                text: [
                  "A violation of ",
                  { field: "text.code", hint: "insert code section" },
                  ", ",
                  { opt: ["for which judgment was entered "], if: "entered" },
                  "on ",
                  { field: "text.date", hint: "insert date" },
                ],
              },
            ],
          },
        ],
      },
      [{ opt: ["AND ", { note: "Repeat for each prior conviction alleged" }, "."], if: "@repeat" }],
      [
        { when: ["priors>1", "!priors>1"], options: [["Each"], ["The"]] },
        " conviction must be proved.",
      ],
    ],
    [priors, entered],
  );
  const text = (n: number): Record<string, string> => {
    const out: Record<string, string> = {};
    for (let k = 1; k <= n; k++) {
      out[`code#${k}`] = `PC ${k}`;
      out[`date#${k}`] = `day ${k}`;
    }
    return out;
  };

  it("validates", () => {
    expect(validateTemplate(list)).toEqual([]);
  });

  it("source prints only the copies CALCRIM prints, then the placeholder", () => {
    expect(renderSource(list)).toEqual([
      "The People allege that the defendant has been convicted of:",
      "[1.] A violation of ______ <insert code section>, [for which judgment was entered ]on ______ <insert date>(;/.)",
      "[AND <Repeat for each prior conviction alleged>.]",
      "(Each/The) conviction must be proved.",
    ]);
  });

  it("gives one numbered element per copy, AND before the last, with per-copy answers", () => {
    const answers = { priors: 3, "entered#1": true, "entered#2": false, "entered#3": false };
    expect(jury(list, { answers, text: text(3) })).toBe(
      [
        "The People allege that the defendant has been convicted of:",
        "1. A violation of PC 1, for which judgment was entered on day 1;",
        "2. A violation of PC 2, on day 2;",
        "AND",
        "3. A violation of PC 3, on day 3.",
        "Each conviction must be proved.",
      ].join("\n\n"),
    );
  });

  it("gives the minimum when the count is unanswered, and asks for it", () => {
    const r = render(list, { answers: { "entered#1": false }, people: {}, text: text(1) });
    expect(toPlainText(r)).toContain("1. A violation of PC 1, on day 1.");
    expect(r.unanswered).toContain("priors");
    expect(r.relevant).toContain("priors");
  });

  it("keeps the count within min and max", () => {
    const capped = tpl(list.body, [{ ...priors, max: 2 }, entered]);
    const out = jury(capped, { answers: { priors: 5, "entered#1": false, "entered#2": false } });
    expect(out).toContain("2. A violation of");
    expect(out).not.toContain("3. A violation of");
    expect(jury(list, { answers: { priors: 0, "entered#1": false } })).toContain("1. A violation");
  });

  it("tags per-copy text with the copy's key in annotated mode", () => {
    const r = render(
      list,
      { answers: { priors: 2, "entered#1": true, "entered#2": false }, people: {}, text: text(2) },
      "annotated",
    );
    const origins = r.blocks.flatMap((b) => b.runs.map((x) => x.origin));
    expect(origins).toContainEqual({ field: "text.date#2" });
    expect(origins).toContainEqual({ question: "entered#1" });
  });

  it("uses each printed copy in turn, then reuses the last (1851)", () => {
    const two = tpl(
      [
        {
          elements: [
            {
              repeat: "priors",
              copies: [
                { n: "1", text: "First form", end: ";" },
                { n: "2", text: "Later form", end: "(;/.)", and: "[AND]" },
              ],
            },
          ],
        },
      ],
      [{ ...priors, min: 2 }],
    );
    expect(validateTemplate(two)).toEqual([]);
    expect(renderSource(two)).toEqual(["1. First form;", "[AND]", "2. Later form(;/.)"]);
    expect(jury(two, { answers: { priors: 3 } })).toBe(
      ["1. First form;", "2. Later form;", "AND", "3. Later form."].join("\n\n"),
    );
    expect(jury(two, { answers: { priors: 2 } })).toBe(
      ["1. First form;", "AND", "2. Later form."].join("\n\n"),
    );
  });

  it("repeats bracketed paragraphs, none when the minimum is zero (3517)", () => {
    const pairs: Question = { id: "pairs", type: "count", min: 0 };
    const copy: Block = [{ opt: [{ field: "text.lesser" }, " is a lesser crime."], if: "@copy" }];
    const t = tpl(["Intro.", { repeat: "pairs", copies: [copy, copy, copy] }, "End."], [pairs]);
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "Intro.",
      "[______ is a lesser crime.]",
      "[______ is a lesser crime.]",
      "[______ is a lesser crime.]",
      "End.",
    ]);
    expect(jury(t, { answers: { pairs: 0 } })).toBe("Intro.\n\nEnd.");
    expect(
      jury(t, {
        answers: { pairs: 4 },
        text: { "lesser#1": "A", "lesser#4": "D", "lesser#2": "B", "lesser#3": "C" },
      }),
    ).toBe(
      [
        "Intro.",
        "A is a lesser crime.",
        "B is a lesser crime.",
        "C is a lesser crime.",
        "D is a lesser crime.",
        "End.",
      ].join("\n\n"),
    );
  });

  it("repeats a sentence inside its paragraph (1500, 765)", () => {
    const t = tpl(
      [
        [
          {
            repeat: "priors",
            copies: [
              ["The defendant was convicted on ", { field: "text.date", hint: "insert date" }, "."],
            ],
          },
          " ",
          { note: "Repeat for each prior conviction alleged", after: "." },
        ],
      ],
      [priors],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual([
      "The defendant was convicted on ______ <insert date>. <Repeat for each prior conviction alleged>.",
    ]);
    expect(jury(t, { answers: { priors: 2 }, text: text(2) })).toBe(
      "The defendant was convicted on day 1. The defendant was convicted on day 2.",
    );
  });

  it("tests a count question with >n", () => {
    const ctx = { answers: { priors: 2 }, flags: {} };
    expect(evalCondition("priors>1", ctx)).toBe(true);
    expect(evalCondition("priors>2", ctx)).toBe(false);
    expect(parseCondition("entered#2 & x").op).toBe("and");
  });

  it("rejects per-copy questions and fields used outside their repeat", () => {
    const leak = tpl(
      [...list.body, [{ opt: ["judgment"], if: "entered" }, " ", { field: "text.date" }]],
      [priors, entered],
    );
    const msgs = validateTemplate(leak).map((i) => i.message);
    expect(msgs).toContainEqual(expect.stringContaining(`"entered" is asked for each copy`));
    expect(msgs).toContainEqual(
      expect.stringContaining(`field "text.date" is filled in for each copy`),
    );
  });

  it("rejects @copy outside a repeat, nested repeats, a non-count repeat and a reused count", () => {
    const msgs = (body: Block[], qs: Question[]): string[] =>
      validateTemplate(tpl(body, qs)).map((i) => i.message);
    expect(msgs([[{ opt: ["x"], if: "@copy" }]], [])).toContainEqual(
      expect.stringContaining("@copy"),
    );
    const inner: Block = { repeat: "priors", copies: ["x"] };
    expect(msgs([{ repeat: "priors", copies: [inner] }], [priors])).toContainEqual(
      "repeatable content can't be nested",
    );
    expect(msgs([{ repeat: "flag", copies: ["x"] }], [bool("flag")])).toContainEqual(
      `"flag" must be a count question`,
    );
    expect(
      msgs(
        [
          { repeat: "priors", copies: ["x"] },
          { repeat: "priors", copies: ["y"] },
        ],
        [priors],
      ),
    ).toContainEqual(`count question "priors" already governs a repeat`);
    expect(
      msgs([{ repeat: "priors", copies: ["x"] }], [priors, { ...bool("q"), each: "nope" }]),
    ).toContainEqual(expect.stringContaining(`"each" must name a count question`));
  });
});

describe("pronouns and verbs made plural by a switch (3261)", () => {
  const t = tpl(
    [
      [
        "The perpetrator",
        { opt: ["s"], if: "pl" },
        " left if ",
        { pronoun: "perp", forms: ["he", "she", "they"], pluralIf: "pl" },
        " ",
        { agree: "perp", sg: "has", pl: "have", alt: true, pluralIf: "pl" },
        " escaped.",
      ],
    ],
    [{ id: "pl", type: "boolean" }],
    { perp: { label: "Perpetrator" } },
  );
  const people = { perp: { pronouns: "she" as const } };

  it("validates", () => {
    expect(validateTemplate(t)).toEqual([]);
  });

  it("uses they/have when the switch is on, whatever the person's pronouns", () => {
    expect(toPlainText(render(t, { answers: { pl: true }, people }))).toBe(
      "The perpetrators left if they have escaped.",
    );
    expect(toPlainText(render(t, { answers: { pl: false }, people }))).toBe(
      "The perpetrator left if she has escaped.",
    );
  });

  it("needs no pronouns for the person when plural", () => {
    const r = render(t, { answers: { pl: true }, people: {} });
    expect(r.missingFields).toEqual([]);
  });
});

describe("italic connectors: “(*great bodily harm*/[*or*] *death*)” (821)", () => {
  const t = tpl(
    [
      [
        "likely to produce ",
        {
          any: "harm",
          options: [[{ em: "harm" }], [{ sep: "or", italic: true }, " ", { em: "death" }]],
        },
        ".",
      ],
    ],
    [multiQ("harm", "o1", "o2")],
  );

  it("validates and round-trips the italic connector", () => {
    expect(validateTemplate(t)).toEqual([]);
    expect(renderSource(t)).toEqual(["likely to produce (*harm*/[*or*] *death*)."]);
  });

  it("prints the connector in italics", () => {
    const r = render(t, { answers: { harm: ["o1", "o2"] }, people: {} });
    expect(toPlainText(r)).toBe("Likely to produce harm or death.");
    expect(r.blocks[0]!.runs.find((x) => x.text === "or")?.em).toBe(true);
  });
});

describe("numbered lists", () => {
  it("keep their printed lowercase with keepCase (1160)", () => {
    const t = tpl([
      ["A trailer is a vehicle that"],
      {
        keepCase: true,
        elements: [
          { n: "1", text: ["has wheels"], end: ";" },
          { n: "2", text: ["is towed"], end: ".", and: "AND" },
        ],
      },
    ]);
    expect(validateTemplate(t)).toEqual([]);
    expect(jury(t, {})).toBe(
      "A trailer is a vehicle that\n\n1. has wheels;\n\nAND\n\n2. is towed.",
    );
  });

  it("continue past lowercase paragraphs that finish an element (2765)", () => {
    const t = tpl(
      [
        {
          elements: [
            { n: "1", text: ["One"], end: ";" },
            { n: "2", text: ["While acting"], end: ":", and: "[AND]" },
          ],
        },
        { keepCase: true, p: [{ opt: ["took money;"], if: "a" }] },
        {
          elements: [{ n: "3", text: ["Three"], end: ".", and: "AND", if: "three" }],
          continues: true,
        },
      ],
      [bool("a"), bool("three")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(jury(t, { answers: { a: true, three: true } })).toBe(
      "1. One;\n\n2. While acting:\n\ntook money;\n\nAND\n\n3. Three.",
    );
    expect(jury(t, { answers: { a: true, three: false } })).toBe(
      "1. One;\n\nAND\n\n2. While acting:\n\ntook money;",
    );
  });

  it("number whole alternative sets from the group's start (1820)", () => {
    const set = (w: string) => ({
      elements: [
        { n: "1", text: [`${w} one`], end: ";" },
        { n: "2", text: [`${w} two`], end: ".", and: "AND" },
      ],
    });
    const t = tpl(
      [{ elements: [{ alt: "alt", options: [set("A"), set("B")], or: "[OR]" }] }],
      [multiQ("alt", "o1", "o2")],
    );
    expect(validateTemplate(t)).toEqual([]);
    expect(jury(t, { answers: { alt: ["o1", "o2"] } })).toBe(
      "1. A one;\n\nAND\n\n2. A two.\n\nOR\n\n1. B one;\n\nAND\n\n2. B two.",
    );
  });
});
