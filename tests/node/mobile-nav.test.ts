import { describe, expect, it } from "vitest";
import {
  beginSwipeGesture,
  canSwipeBackFromPane,
  createMobileNavState,
  finishSwipeGesture,
  isMobileLayoutWidth,
  isSwipeRightBack,
  moveSwipeGesture,
  reduceMobileNav,
  SWIPE_BACK_MIN_DX,
} from "../../src/shared/mobile-nav";

describe("mobile drilldown state transitions", () => {
  it("starts on collections and drills into a list, then the editor", () => {
    let state = createMobileNavState();
    expect(state.pane).toBe("collections");

    state = reduceMobileNav(state, { type: "open-collection" });
    expect(state.pane).toBe("list");

    state = reduceMobileNav(state, { type: "select-note" });
    expect(state.pane).toBe("editor");
  });

  it("opens the notes list from a tag or a non-empty search", () => {
    expect(reduceMobileNav(createMobileNavState(), { type: "open-tag" }).pane).toBe("list");
    expect(reduceMobileNav(createMobileNavState(), { type: "search", query: "receipt" }).pane).toBe("list");
    expect(reduceMobileNav(createMobileNavState(), { type: "search", query: "   " }).pane).toBe("collections");
  });

  it("returns to collections when search is cancelled", () => {
    expect(reduceMobileNav(createMobileNavState("list"), { type: "cancel-search" }).pane).toBe("collections");
    expect(reduceMobileNav(createMobileNavState("collections"), { type: "cancel-search" }).pane).toBe("collections");
  });

  it("opens the full editor for a new note", () => {
    expect(reduceMobileNav(createMobileNavState("list"), { type: "new-note" }).pane).toBe("editor");
    expect(reduceMobileNav(createMobileNavState(), { type: "new-note" }).pane).toBe("editor");
  });

  it("walks back from the editor to the list, then to collections", () => {
    let state = createMobileNavState("editor");
    state = reduceMobileNav(state, { type: "back" });
    expect(state.pane).toBe("list");
    state = reduceMobileNav(state, { type: "back" });
    expect(state.pane).toBe("collections");
    state = reduceMobileNav(state, { type: "back" });
    expect(state.pane).toBe("collections");
  });

  it("returns to the notes list after deleting a note", () => {
    expect(reduceMobileNav(createMobileNavState("editor"), { type: "delete-note" }).pane).toBe("list");
  });

  it("restores the editor on mobile only when a note is already open", () => {
    expect(reduceMobileNav(createMobileNavState("list"), { type: "enter-mobile", hasOpenNote: true }).pane).toBe("editor");
    expect(reduceMobileNav(createMobileNavState("editor"), { type: "enter-mobile", hasOpenNote: false }).pane).toBe(
      "collections",
    );
  });

  it("treats widths at the existing 900px breakpoint as mobile", () => {
    expect(isMobileLayoutWidth(390)).toBe(true);
    expect(isMobileLayoutWidth(900)).toBe(true);
    expect(isMobileLayoutWidth(901)).toBe(false);
  });
});

describe("swipe-right back detection", () => {
  it("accepts a deliberate rightward swipe", () => {
    expect(
      isSwipeRightBack({
        startX: 24,
        startY: 180,
        endX: 24 + SWIPE_BACK_MIN_DX,
        endY: 188,
      }),
    ).toBe(true);
  });

  it("rejects short, leftward, or mostly vertical gestures", () => {
    expect(isSwipeRightBack({ startX: 40, startY: 120, endX: 80, endY: 122 })).toBe(false);
    expect(isSwipeRightBack({ startX: 180, startY: 120, endX: 40, endY: 118 })).toBe(false);
    expect(isSwipeRightBack({ startX: 30, startY: 80, endX: 120, endY: 180 })).toBe(false);
  });

  it("does not hijack horizontal scrolling that started in a code block or table", () => {
    expect(
      isSwipeRightBack({
        startX: 20,
        startY: 200,
        endX: 160,
        endY: 204,
        startedInHorizontalScroller: true,
      }),
    ).toBe(false);
  });

  it("cancels the gesture once vertical scrolling dominates", () => {
    let gesture = beginSwipeGesture({ x: 30, y: 100 });
    gesture = moveSwipeGesture(gesture, { x: 36, y: 140 });
    gesture = moveSwipeGesture(gesture, { x: 140, y: 148 });
    expect(gesture.cancelled).toBe(true);
    expect(finishSwipeGesture(gesture)).toBe(false);
  });

  it("completes a tracked right swipe that stays mostly horizontal", () => {
    let gesture = beginSwipeGesture({ x: 18, y: 220 });
    gesture = moveSwipeGesture(gesture, { x: 54, y: 224 });
    gesture = moveSwipeGesture(gesture, { x: 118, y: 228 });
    expect(finishSwipeGesture(gesture)).toBe(true);
  });

  it("only allows swipe-back from the list or editor panes", () => {
    expect(canSwipeBackFromPane("collections")).toBe(false);
    expect(canSwipeBackFromPane("list")).toBe(true);
    expect(canSwipeBackFromPane("editor")).toBe(true);
  });
});
