import { describe, expect, it, vi } from "vitest";
import {
  copyTextToClipboard,
  createExportMenuState,
  EXPORT_COPIED_LABEL,
  noteMarkdownForExport,
  notePreviewContent,
  reduceExportMenu,
} from "../../src/shared/note-export";

describe("export menu behavior", () => {
  it("toggles open and closed from the Export button", () => {
    const opened = reduceExportMenu(createExportMenuState(), { type: "toggle" });
    expect(opened.open).toBe(true);
    expect(reduceExportMenu(opened, { type: "toggle" }).open).toBe(false);
  });

  it("closes on outside click, Escape, or selecting an item", () => {
    const open = { open: true };
    expect(reduceExportMenu(open, { type: "outside" }).open).toBe(false);
    expect(reduceExportMenu(open, { type: "escape" }).open).toBe(false);
    expect(reduceExportMenu(open, { type: "select" }).open).toBe(false);
    expect(reduceExportMenu(open, { type: "close" }).open).toBe(false);
  });
});

describe("Markdown clipboard export", () => {
  it("prepends the note title unless the body already starts with that H1", () => {
    expect(noteMarkdownForExport("Groceries", "- milk\n- eggs")).toBe("# Groceries\n\n- milk\n- eggs\n");
    expect(noteMarkdownForExport("Groceries", "# Groceries\n\n- milk")).toBe("# Groceries\n\n- milk\n");
    expect(noteMarkdownForExport("Groceries", "# Other\n\nBody")).toBe("# Groceries\n\n# Other\n\nBody\n");
    expect(noteMarkdownForExport("", "Just a body")).toBe("# Untitled\n\nJust a body\n");
    expect(noteMarkdownForExport("Empty", "")).toBe("# Empty\n");
  });

  it("copies Markdown through the clipboard API", async () => {
    const writeText = vi.fn(async () => undefined);
    const markdown = noteMarkdownForExport("Agenda", "Discuss **roadmap**.");
    await expect(copyTextToClipboard(markdown, { writeText })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("# Agenda\n\nDiscuss **roadmap**.\n");
    expect(EXPORT_COPIED_LABEL).toBe("Copied Markdown");
  });

  it("falls back when the clipboard API is missing or rejects", async () => {
    const fallback = vi.fn(() => true);
    await expect(copyTextToClipboard("plain", null, fallback)).resolves.toBe(true);
    expect(fallback).toHaveBeenCalledWith("plain");

    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    await expect(copyTextToClipboard("retry", { writeText }, fallback)).resolves.toBe(true);
    expect(fallback).toHaveBeenCalledWith("retry");
  });
});

describe("print-preview pop-out content", () => {
  it("renders the title separately and drops a matching leading H1 from the body", () => {
    expect(notePreviewContent("Trip", "# Trip\n\nPack bags.")).toEqual({
      title: "Trip",
      body: "Pack bags.",
    });
    expect(notePreviewContent("Trip", "Pack bags.")).toEqual({
      title: "Trip",
      body: "Pack bags.",
    });
    expect(notePreviewContent("Trip", "# Other\n\nKeep heading.")).toEqual({
      title: "Trip",
      body: "# Other\n\nKeep heading.",
    });
  });
});
