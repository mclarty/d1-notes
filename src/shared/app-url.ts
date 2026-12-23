export interface AppViewParams {
  noteId: string | null;
  popout: boolean;
  shared: boolean;
}

export const POPOUT_WINDOW_FEATURES = "popup=yes,width=920,height=780";

export function parseAppSearch(search: string): AppViewParams {
  const raw = search.startsWith("?") ? search.slice(1) : search;
  const params = new URLSearchParams(raw);
  const note = params.get("note")?.trim() || "";
  return {
    noteId: note && note !== "new" ? note : null,
    popout: params.get("popout") === "1" || params.get("popout") === "true",
    shared: params.get("shared") === "1",
  };
}

export function isPopoutMode(search: string): boolean {
  return parseAppSearch(search).popout;
}

export function buildPopoutUrl(noteId: string, origin = ""): string {
  const params = new URLSearchParams({ note: noteId, popout: "1" });
  const prefix = origin.replace(/\/$/, "");
  return `${prefix}/?${params.toString()}`;
}

export function popoutWindowName(noteId: string): string {
  return `d1-note-${noteId}`;
}
