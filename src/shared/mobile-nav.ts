export const MOBILE_LAYOUT_MAX_WIDTH = 900;

export type MobilePane = "collections" | "list" | "editor";

export interface MobileNavState {
  pane: MobilePane;
}

export type MobileNavEvent =
  | { type: "open-collection" }
  | { type: "open-tag" }
  | { type: "search"; query: string }
  | { type: "cancel-search" }
  | { type: "select-note" }
  | { type: "new-note" }
  | { type: "back" }
  | { type: "delete-note" }
  | { type: "enter-mobile"; hasOpenNote: boolean }
  | { type: "leave-mobile" };

export const SWIPE_BACK_MIN_DX = 72;
export const SWIPE_BACK_MAX_DY = 56;
export const SWIPE_VERTICAL_CANCEL_DY = 18;
export const SWIPE_HORIZONTAL_DOMINANCE = 1.15;

export interface SwipePoint {
  x: number;
  y: number;
}

export interface SwipeGesture {
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  cancelled: boolean;
  startedInHorizontalScroller: boolean;
}

export interface SwipeBackSample {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  startedInHorizontalScroller?: boolean;
}

export function createMobileNavState(pane: MobilePane = "collections"): MobileNavState {
  return { pane };
}

export function isMobileLayoutWidth(width: number, maxWidth = MOBILE_LAYOUT_MAX_WIDTH): boolean {
  return Number.isFinite(width) && width <= maxWidth;
}

export function reduceMobileNav(state: MobileNavState, event: MobileNavEvent): MobileNavState {
  switch (event.type) {
    case "open-collection":
    case "open-tag":
      return { pane: "list" };
    case "search":
      return event.query.trim() ? { pane: "list" } : state;
    case "cancel-search":
      return { pane: "collections" };
    case "select-note":
    case "new-note":
      return { pane: "editor" };
    case "back":
      if (state.pane === "editor") return { pane: "list" };
      if (state.pane === "list") return { pane: "collections" };
      return state;
    case "delete-note":
      return { pane: "list" };
    case "enter-mobile":
      return { pane: event.hasOpenNote ? "editor" : "collections" };
    case "leave-mobile":
      return state;
    default:
      return state;
  }
}

export function beginSwipeGesture(
  point: SwipePoint,
  startedInHorizontalScroller = false,
): SwipeGesture {
  return {
    startX: point.x,
    startY: point.y,
    lastX: point.x,
    lastY: point.y,
    cancelled: startedInHorizontalScroller,
    startedInHorizontalScroller,
  };
}

export function moveSwipeGesture(gesture: SwipeGesture, point: SwipePoint): SwipeGesture {
  const next: SwipeGesture = {
    ...gesture,
    lastX: point.x,
    lastY: point.y,
  };
  if (next.cancelled) return next;
  const dx = next.lastX - next.startX;
  const dy = next.lastY - next.startY;
  if (Math.abs(dy) >= SWIPE_VERTICAL_CANCEL_DY && Math.abs(dy) > Math.abs(dx)) {
    next.cancelled = true;
  }
  return next;
}

export function isSwipeRightBack(sample: SwipeBackSample): boolean {
  if (sample.startedInHorizontalScroller) return false;
  const dx = sample.endX - sample.startX;
  const dy = sample.endY - sample.startY;
  if (dx < SWIPE_BACK_MIN_DX) return false;
  if (Math.abs(dy) > SWIPE_BACK_MAX_DY) return false;
  if (Math.abs(dy) * SWIPE_HORIZONTAL_DOMINANCE >= dx) return false;
  return true;
}

export function finishSwipeGesture(gesture: SwipeGesture): boolean {
  if (gesture.cancelled || gesture.startedInHorizontalScroller) return false;
  return isSwipeRightBack({
    startX: gesture.startX,
    startY: gesture.startY,
    endX: gesture.lastX,
    endY: gesture.lastY,
    startedInHorizontalScroller: gesture.startedInHorizontalScroller,
  });
}

export function canSwipeBackFromPane(pane: MobilePane): boolean {
  return pane === "list" || pane === "editor";
}
