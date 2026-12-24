import { describe, expect, it } from "vitest";
import {
  addTagToList,
  consumeTagDelimiters,
  formatCommittedTags,
  normalizeTag,
  parseCommittedTags,
  nextSelectedTag,
  removeTagFromList,
  splitTagInput,
} from "../../src/shared/tags";

describe("tag parsing", () => {
  it("trims whitespace, strips leading hashes, and drops empties", () => {
    expect(normalizeTag("  #receipt  ")).toBe("receipt");
    expect(normalizeTag("###")).toBe("");
    expect(parseCommittedTags(" receipt, #travel, , receipt ")).toEqual(["receipt", "travel"]);
  });

  it("splits on commas or spaces and ignores duplicates", () => {
    expect(splitTagInput("alpha, beta gamma")).toEqual(["alpha", "beta", "gamma"]);
    expect(addTagToList(["Receipt"], "receipt")).toEqual(["Receipt"]);
    expect(addTagToList(["receipt"], "#travel")).toEqual(["receipt", "travel"]);
  });

  it("commits completed tokens when a delimiter is typed", () => {
    expect(consumeTagDelimiters("rec")).toEqual({ committed: [], remainder: "rec" });
    expect(consumeTagDelimiters("receipt,")).toEqual({ committed: ["receipt"], remainder: "" });
    expect(consumeTagDelimiters("receipt travel")).toEqual({ committed: ["receipt"], remainder: "travel" });
    expect(consumeTagDelimiters("#paper ")).toEqual({ committed: ["paper"], remainder: "" });
  });

  it("removes a tag case-insensitively and formats the stored list", () => {
    expect(removeTagFromList(["receipt", "Travel"], "travel")).toEqual(["receipt"]);
    expect(formatCommittedTags([" receipt ", "#travel", "receipt"])).toBe("receipt, travel");
  });

  it("toggles a selected tag filter off when the same tag is tapped again", () => {
    expect(nextSelectedTag(null, "receipt")).toBe("receipt");
    expect(nextSelectedTag("receipt", "travel")).toBe("travel");
    expect(nextSelectedTag("receipt", "receipt")).toBeNull();
  });
});
