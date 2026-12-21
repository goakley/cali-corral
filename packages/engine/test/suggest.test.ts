import { describe, expect, it } from "vitest";
import { article, suggestAnswers } from "../src/suggest.ts";
import type { Template } from "../src/types.ts";
import { validateTemplate } from "../src/validate.ts";

describe("article", () => {
  it.each([
    ["deputy sheriff", "a"],
    ["officer", "an"],
    ["emergency medical technician", "an"],
    ["university police officer", "a"],
    ["honorary", "an"],
    ["“executive officer”", "an"],
  ])("%s → %s", (w, a) => {
    expect(article(w)).toBe(a);
  });
});

describe("suggestFrom", () => {
  const t = {
    schema: 1,
    id: "999",
    title: "Test",
    source: { file: "x", release: "x", revision_line: "x", body_sha256: "0".repeat(64) },
    review: "machine-checked",
    questions: [
      {
        id: "first",
        type: "multi",
        options: [
          { id: "a", label: "a" },
          { id: "b", label: "b" },
        ],
      },
      {
        id: "again",
        type: "multi",
        suggestFrom: "first",
        options: [
          { id: "a", label: "a" },
          { id: "b", label: "b" },
        ],
      },
    ],
    body: [
      [{ any: "first", options: [["a"], [{ sep: "or" }, " b"]] }],
      [{ any: "again", options: [["a"], [{ sep: "or" }, " b"]] }],
    ],
  } as Template;

  it("suggests the earlier list's answer for the repeated one", () => {
    expect(suggestAnswers(t, { answers: { first: ["b"] }, people: {} })).toEqual({ again: ["b"] });
    expect(suggestAnswers(t, { answers: {}, people: {} })).toEqual({});
  });

  it("validates, and rejects a source with different options", () => {
    expect(validateTemplate(t)).toEqual([]);
    const bad = structuredClone(t);
    (bad.questions![0] as { options: unknown[] }).options = [
      { id: "a", label: "a" },
      { id: "c", label: "c" },
    ];
    expect(validateTemplate(bad).map((i) => i.message)).toContain(
      "suggestFrom needs a question of the same type and options",
    );
  });
});

describe("suggestions from the number of copies (Q12)", () => {
  const base = (questions: unknown[]): Template =>
    ({
      schema: 1,
      id: "999",
      title: "Test",
      source: { file: "x", release: "x", revision_line: "x", body_sha256: "0".repeat(64) },
      review: "machine-checked",
      questions,
      body: [
        {
          elements: [
            { repeat: "priors", copies: [{ n: "1", text: "A conviction", end: "(;/.)" }] },
          ],
        },
        [
          "Prove ",
          { choice: "each", options: [["the"], ["each"]] },
          " alleged conviction",
          { opt: [" separately"], if: "separately" },
          ".",
        ],
      ],
    }) as Template;
  const priors = { id: "priors", type: "count", min: 1 };
  const each = {
    id: "each",
    type: "choice",
    options: [
      { id: "the", label: "the" },
      { id: "each", label: "each" },
    ],
    suggest: { when: "priors>1", then: "each", else: "the" },
  };
  const separately = {
    id: "separately",
    type: "boolean",
    suggest: { when: "priors>1", then: true, else: false },
  };
  const t = base([priors, each, separately]);
  const input = (answers: Record<string, number>) => ({ answers, people: {} });

  it("validates", () => {
    expect(validateTemplate(t)).toEqual([]);
  });

  it("suggests the plural wording for two or more copies, the singular for one", () => {
    expect(suggestAnswers(t, input({ priors: 3 }))).toEqual({ each: "each", separately: true });
    expect(suggestAnswers(t, input({ priors: 1 }))).toEqual({ each: "the", separately: false });
  });

  it("suggests nothing until the count is answered", () => {
    expect(suggestAnswers(t, input({}))).toEqual({});
  });

  it("follows only known questions, with answers the question allows", () => {
    const msgs = (qs: unknown[]): string[] => validateTemplate(base(qs)).map((i) => i.message);
    expect(
      msgs([priors, each, { ...separately, suggest: { when: "nosuch", then: true, else: false } }]),
    ).toContainEqual(`a suggestion follows unknown question "nosuch"`);
    expect(
      msgs([
        priors,
        { ...each, suggest: { when: "priors>1", then: "every", else: "the" } },
        separately,
      ]),
    ).toContainEqual(`"then" and "else" must be option ids`);
    expect(
      msgs([
        priors,
        each,
        { ...separately, suggest: { when: "priors>1", then: "yes", else: false } },
      ]),
    ).toContainEqual(`"then" and "else" must be true or false`);
  });

  it("follows a multi question once it is answered (2980's [either])", () => {
    const intents = {
      id: "intents",
      type: "multi",
      options: [
        { id: "general", label: "general criminal intent" },
        { id: "negligence", label: "criminal negligence" },
      ],
    };
    const either = {
      id: "either",
      type: "boolean",
      suggest: { when: "intents~general & intents~negligence", then: true, else: false },
    };
    const tm = {
      schema: 1,
      id: "999",
      title: "Test",
      source: { file: "x", release: "x", revision_line: "x", body_sha256: "0".repeat(64) },
      review: "machine-checked",
      questions: [intents, either],
      body: [
        [
          "Act with ",
          { opt: ["either "], if: "either" },
          {
            any: "intents",
            options: [["general criminal intent"], [{ sep: "or" }, " criminal negligence"]],
          },
          ".",
        ],
      ],
    } as unknown as Template;
    expect(validateTemplate(tm)).toEqual([]);
    const s = (answers: Record<string, string[]>) => suggestAnswers(tm, { answers, people: {} });
    expect(s({})).toEqual({});
    expect(s({ intents: [] })).toEqual({});
    expect(s({ intents: ["negligence"] })).toEqual({ either: false });
    expect(s({ intents: ["general", "negligence"] })).toEqual({ either: true });
  });

  it("follows a plural switch: “[a] statement[s]”", () => {
    const plural = { id: "plural", type: "boolean" };
    const a = { id: "a", type: "boolean", suggest: { when: "plural", then: false, else: true } };
    const tm = {
      schema: 1,
      id: "999",
      title: "Test",
      source: { file: "x", release: "x", revision_line: "x", body_sha256: "0".repeat(64) },
      review: "machine-checked",
      questions: [plural, a],
      body: [
        [
          "He considered ",
          { opt: ["a"], if: "a" },
          " statement",
          { opt: ["s"], if: "plural" },
          ".",
        ],
      ],
    } as unknown as Template;
    expect(validateTemplate(tm)).toEqual([]);
    const s = (answers: Record<string, boolean>) => suggestAnswers(tm, { answers, people: {} });
    expect(s({})).toEqual({});
    expect(s({ plural: true })).toEqual({ a: false });
    expect(s({ plural: false })).toEqual({ a: true });
  });
});

describe("a/an from the chosen words (863)", () => {
  const tm = {
    schema: 1,
    id: "999",
    title: "Test",
    source: { file: "x", release: "x", revision_line: "x", body_sha256: "0".repeat(64) },
    review: "machine-checked",
    questions: [
      {
        id: "a_an",
        type: "choice",
        options: [
          { id: "o1", label: "a" },
          { id: "o2", label: "an" },
        ],
        articleFor: "who",
      },
      {
        id: "who",
        type: "multi",
        options: [
          { id: "driver", label: "driver" },
          { id: "operator", label: "operator" },
          { id: "other", label: "[other] worker" },
        ],
      },
    ],
    body: [
      [
        "Was ",
        { choice: "a_an", options: [["a"], ["an"]] },
        " ",
        {
          any: "who",
          options: [["driver"], [{ sep: "or" }, " operator"], [{ sep: "or" }, " other worker"]],
        },
        ".",
      ],
    ],
  } as unknown as Template;
  const s = (answers: Record<string, string[]>) => suggestAnswers(tm, { answers, people: {} });

  it("validates", () => {
    expect(validateTemplate(tm)).toEqual([]);
  });

  it("suggests from the first chosen item, in printed order", () => {
    expect(s({ who: ["operator"] })).toEqual({ a_an: "o2" });
    expect(s({ who: ["operator", "driver"] })).toEqual({ a_an: "o1" });
  });

  it("makes no guess before an answer or from a label that isn't a plain word", () => {
    expect(s({})).toEqual({});
    expect(s({ who: ["other"] })).toEqual({});
  });
});

describe("articleFor a linked choice (863)", () => {
  const t = {
    schema: 1,
    id: "999",
    title: "Test",
    source: { file: "x", release: "x", revision_line: "x", body_sha256: "0".repeat(64) },
    review: "machine-checked",
    questions: [
      {
        id: "role",
        type: "choice",
        options: [
          { id: "o1", label: "operator" },
          { id: "o2", label: "driver" },
        ],
      },
      {
        id: "a_an",
        type: "choice",
        options: [
          { id: "o1", label: "a" },
          { id: "o2", label: "an" },
        ],
        articleFor: "role_2",
      },
      {
        id: "role_2",
        type: "choice",
        options: [
          { id: "o1", label: "operator" },
          { id: "o2", label: "driver" },
        ],
      },
    ],
    body: [
      ["The ", { choice: "role", options: [["operator"], ["driver"]] }, "."],
      [
        "As ",
        { choice: "a_an", options: [["a"], ["an"]] },
        " ",
        {
          choice: "role_2",
          options: [["operator"], ["driver"]],
          link: { q: "role", map: ["o1", "o2"] },
        },
        ".",
      ],
    ],
  } as unknown as Template;

  it("validates", () => {
    expect(validateTemplate(t)).toEqual([]);
  });

  it("follows the earlier answer, not the linked question's own stale one", () => {
    expect(suggestAnswers(t, { answers: { role: "o1", role_2: "o2" }, people: {} }).a_an).toBe(
      "o2",
    );
    expect(suggestAnswers(t, { answers: { role: "o2" }, people: {} }).a_an).toBe("o1");
  });
});
