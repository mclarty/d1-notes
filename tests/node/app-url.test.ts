import { describe, expect, it } from "vitest";
import { buildPopoutUrl, isPopoutMode, parseAppSearch, popoutWindowName } from "../../src/shared/app-url";

describe("pop-out URL and mode parsing", () => {
  it("parses note id and pop-out mode from the query string", () => {
    expect(parseAppSearch("?note=abc123&popout=1")).toEqual({
      noteId: "abc123",
      popout: true,
      shared: false,
    });
    expect(parseAppSearch("note=abc123&popout=true&shared=1")).toEqual({
      noteId: "abc123",
      popout: true,
      shared: true,
    });
  });

  it("ignores missing or placeholder note ids", () => {
    expect(parseAppSearch("")).toEqual({ noteId: null, popout: false, shared: false });
    expect(parseAppSearch("?note=new&popout=1").noteId).toBeNull();
    expect(isPopoutMode("?popout=1")).toBe(true);
    expect(isPopoutMode("?note=abc123")).toBe(false);
  });

  it("builds a standalone pop-out URL for a saved note", () => {
    expect(buildPopoutUrl("note-42")).toBe("/?note=note-42&popout=1");
    expect(buildPopoutUrl("note-42", "https://notes.mclarty.me")).toBe("https://notes.mclarty.me/?note=note-42&popout=1");
    expect(popoutWindowName("note-42")).toBe("d1-note-note-42");
  });
});
