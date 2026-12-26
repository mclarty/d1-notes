import { describe, expect, it } from "vitest";
import {
  buildPopoutUrl,
  buildPrintPreviewUrl,
  isPopoutMode,
  isPrintPreviewMode,
  parseAppSearch,
  popoutWindowName,
  printPreviewWindowName,
} from "../../src/shared/app-url";

describe("pop-out URL and mode parsing", () => {
  it("parses note id and pop-out mode from the query string", () => {
    expect(parseAppSearch("?note=abc123&popout=1")).toEqual({
      noteId: "abc123",
      popout: true,
      preview: false,
      print: false,
      shared: false,
    });
    expect(parseAppSearch("note=abc123&popout=true&shared=1")).toEqual({
      noteId: "abc123",
      popout: true,
      preview: false,
      print: false,
      shared: true,
    });
  });

  it("ignores missing or placeholder note ids", () => {
    expect(parseAppSearch("")).toEqual({ noteId: null, popout: false, preview: false, print: false, shared: false });
    expect(parseAppSearch("?note=new&popout=1").noteId).toBeNull();
    expect(isPopoutMode("?popout=1")).toBe(true);
    expect(isPopoutMode("?note=abc123")).toBe(false);
  });

  it("builds a standalone pop-out URL for a saved note", () => {
    expect(buildPopoutUrl("note-42")).toBe("/?note=note-42&popout=1");
    expect(buildPopoutUrl("note-42", "https://notes.example.com")).toBe("https://notes.example.com/?note=note-42&popout=1");
    expect(popoutWindowName("note-42")).toBe("d1-note-note-42");
  });

  it("opens print preview as a pop-out with preview and print flags", () => {
    expect(parseAppSearch("?note=abc123&popout=1&preview=1&print=1")).toEqual({
      noteId: "abc123",
      popout: true,
      preview: true,
      print: true,
      shared: false,
    });
    expect(parseAppSearch("?note=abc123&print=1")).toEqual({
      noteId: "abc123",
      popout: true,
      preview: true,
      print: true,
      shared: false,
    });
    expect(isPrintPreviewMode("?note=abc123&preview=1")).toBe(true);
    expect(buildPrintPreviewUrl("note-42")).toBe("/?note=note-42&popout=1&preview=1&print=1");
    expect(buildPrintPreviewUrl("note-42", "https://notes.example.com")).toBe(
      "https://notes.example.com/?note=note-42&popout=1&preview=1&print=1",
    );
    expect(printPreviewWindowName("note-42")).toBe("d1-note-print-note-42");
    expect(printPreviewWindowName("note-42")).not.toBe(popoutWindowName("note-42"));
  });
});
