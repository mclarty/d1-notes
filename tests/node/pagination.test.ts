import { describe, expect, it } from "vitest";
import { clampPage, pageCountFor, pageForItemIndex, paginateList } from "../../src/shared/pagination";

describe("notes list pagination", () => {
  const notes = Array.from({ length: 62 }, (_, index) => `note-${index + 1}`);

  it("slices a large collection into stable pages", () => {
    const first = paginateList(notes, 1, 25);
    expect(first.items).toHaveLength(25);
    expect(first.start).toBe(1);
    expect(first.end).toBe(25);
    expect(first.pageCount).toBe(3);
    expect(first.total).toBe(62);

    const last = paginateList(notes, 3, 25);
    expect(last.items).toEqual(notes.slice(50));
    expect(last.start).toBe(51);
    expect(last.end).toBe(62);
  });

  it("clamps out-of-range pages and reports empty lists cleanly", () => {
    expect(pageCountFor(0, 25)).toBe(1);
    expect(clampPage(9, 62, 25)).toBe(3);
    expect(clampPage(0, 62, 25)).toBe(1);
    expect(paginateList([], 4, 25)).toEqual({
      page: 1,
      pageCount: 1,
      pageSize: 25,
      total: 0,
      start: 0,
      end: 0,
      items: [],
    });
  });

  it("finds the page that contains a selected note index", () => {
    expect(pageForItemIndex(0, 25)).toBe(1);
    expect(pageForItemIndex(24, 25)).toBe(1);
    expect(pageForItemIndex(25, 25)).toBe(2);
    expect(pageForItemIndex(-1, 25)).toBe(1);
  });
});
