export interface AppViewParams {
  noteId: string | null;
  popout: boolean;
  preview: boolean;
  print: boolean;
  shared: boolean;
}

export const POPOUT_WINDOW_FEATURES = "popup=yes,width=920,height=780";

function flagEnabled(params: URLSearchParams, name: string): boolean {
  const value = params.get(name);
  return value === "1" || value === "true";
}

export function parseAppSearch(search: string): AppViewParams {
  const raw = search.startsWith("?") ? search.slice(1) : search;
  const params = new URLSearchParams(raw);
  const note = params.get("note")?.trim() || "";
  const preview = flagEnabled(params, "preview") || flagEnabled(params, "print");
  const print = flagEnabled(params, "print");
  return {
    noteId: note && note !== "new" ? note : null,
    popout: flagEnabled(params, "popout") || preview,
    preview,
    print,
    shared: params.get("shared") === "1",
  };
}

export function isPopoutMode(search: string): boolean {
  return parseAppSearch(search).popout;
}

export function isPrintPreviewMode(search: string): boolean {
  return parseAppSearch(search).preview;
}

export function buildPopoutUrl(
  noteId: string,
  origin = "",
  options: { preview?: boolean; print?: boolean } = {},
): string {
  const params = new URLSearchParams({ note: noteId, popout: "1" });
  if (options.preview || options.print) params.set("preview", "1");
  if (options.print) params.set("print", "1");
  const prefix = origin.replace(/\/$/, "");
  return `${prefix}/?${params.toString()}`;
}

export function buildPrintPreviewUrl(noteId: string, origin = ""): string {
  return buildPopoutUrl(noteId, origin, { preview: true, print: true });
}

export function popoutWindowName(noteId: string): string {
  return `d1-note-${noteId}`;
}

export function printPreviewWindowName(noteId: string): string {
  return `d1-note-print-${noteId}`;
}
