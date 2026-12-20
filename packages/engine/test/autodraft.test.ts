import { describe, expect, it } from "vitest";
import { draftRecord } from "../scripts/autodraft.ts";
import { loadExtracted } from "./corpus.ts";

describe("auto-draft", () => {
  it("keeps a mid-sentence “and/or” as text, not alternatives (3590, 3220)", () => {
    for (const id of ["3590", "3220"]) {
      const body = JSON.stringify(draftRecord(loadExtracted(id)).body);
      expect(body).toMatch(/and\/or (trauma|loss)/);
      expect(body).not.toMatch(/"or (trauma|loss)/);
    }
  });
});
