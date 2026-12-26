import { DEFAULT_APP_NAME } from "./config";
import { parseDateFormatPreference, type DateFormatPreference } from "./dates";

export type ThemePreference = "system" | "light" | "dark";

export interface InstanceSettings {
  appName: string;
  displayName: string | null;
  dateFormat: DateFormatPreference;
  theme: ThemePreference;
  publicNotesEnabled: boolean;
  defaultCollectionName: string;
}

export const DEFAULT_THEME: ThemePreference = "system";
export const DEFAULT_COLLECTION_NAME = "Notes";
export const INSTANCE_SETTINGS_ID = "default";

export function parseThemePreference(value: string | null | undefined): ThemePreference {
  return value === "light" || value === "dark" ? value : DEFAULT_THEME;
}

export function defaultInstanceSettings(appName = DEFAULT_APP_NAME): InstanceSettings {
  return {
    appName: appName.trim() || DEFAULT_APP_NAME,
    displayName: null,
    dateFormat: "iso",
    theme: DEFAULT_THEME,
    publicNotesEnabled: true,
    defaultCollectionName: DEFAULT_COLLECTION_NAME,
  };
}

export function normalizeInstanceSettings(
  input: Partial<InstanceSettings> | null | undefined,
  fallbackAppName = DEFAULT_APP_NAME,
): InstanceSettings {
  const defaults = defaultInstanceSettings(fallbackAppName);
  const appName = input?.appName?.trim() || defaults.appName;
  const displayName = input?.displayName?.trim() || null;
  const defaultCollectionName = input?.defaultCollectionName?.trim() || defaults.defaultCollectionName;
  return {
    appName,
    displayName,
    dateFormat: parseDateFormatPreference(input?.dateFormat),
    theme: parseThemePreference(input?.theme),
    publicNotesEnabled: input?.publicNotesEnabled !== false,
    defaultCollectionName,
  };
}

export function isInitializedOwner(owner: { id?: string } | null | undefined): boolean {
  return Boolean(owner?.id);
}
