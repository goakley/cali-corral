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
