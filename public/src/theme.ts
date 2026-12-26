import { parseThemePreference, type ThemePreference } from "../../src/shared/instance";

export const THEME_STORAGE_KEY = "d1-notes-theme";

export function readThemePreference(storage?: Pick<Storage, "getItem"> | null): ThemePreference {
  try {
    return parseThemePreference(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

export function writeThemePreference(
  preference: ThemePreference,
  storage?: Pick<Storage, "setItem"> | null,
): ThemePreference {
  const next = parseThemePreference(preference);
  try {
    storage?.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Ignore quota or private-mode storage failures.
  }
  applyThemePreference(next);
  return next;
}

export function applyThemePreference(preference: ThemePreference): void {
  const theme = parseThemePreference(preference);
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
}
