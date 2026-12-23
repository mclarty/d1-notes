export const DATE_FORMAT_STORAGE_KEY = "d1-notes-date-format";

export type DateFormatPreference = "iso" | "locale";

export const DEFAULT_DATE_FORMAT: DateFormatPreference = "iso";

export function parseDateFormatPreference(value: string | null | undefined): DateFormatPreference {
  return value === "locale" ? "locale" : DEFAULT_DATE_FORMAT;
}

export interface DateFormatStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readDateFormatPreference(storage?: DateFormatStorage | null): DateFormatPreference {
  try {
    return parseDateFormatPreference(storage?.getItem(DATE_FORMAT_STORAGE_KEY));
  } catch {
    return DEFAULT_DATE_FORMAT;
  }
}

export function writeDateFormatPreference(
  preference: DateFormatPreference,
  storage?: DateFormatStorage | null,
): DateFormatPreference {
  const next = parseDateFormatPreference(preference);
  try {
    storage?.setItem(DATE_FORMAT_STORAGE_KEY, next);
  } catch {
    // Ignore quota or private-mode storage failures; the in-memory default still applies.
  }
  return next;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Local calendar date as YYYY-MM-DD so the displayed day does not shift with UTC conversion. */
export function formatLocalIsoDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** UTC calendar date as YYYY-MM-DD for public SSR pages that do not know the visitor timezone. */
export function formatUtcIsoDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function formatLocaleDate(timestamp: number, locale?: string): string {
  return new Date(timestamp).toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatDisplayDate(
  timestamp: number,
  preference: DateFormatPreference = DEFAULT_DATE_FORMAT,
  locale?: string,
): string {
  return preference === "locale" ? formatLocaleDate(timestamp, locale) : formatLocalIsoDate(timestamp);
}

export function formatDisplayDateTime(
  timestamp: number,
  preference: DateFormatPreference = DEFAULT_DATE_FORMAT,
  locale?: string,
): string {
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  return `${formatDisplayDate(timestamp, preference, locale)} ${time}`;
}

export function formatIso8601(timestamp: number): string {
  const date = new Date(timestamp);
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  const offset = `${sign}${pad2(Math.floor(absolute / 60))}:${pad2(absolute % 60)}`;
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}${offset}`
  );
}

export function formatCompactRelativeTime(timestamp: number, now = Date.now()): string {
  const abs = Math.abs(now - timestamp);

  if (abs < 45_000) return "now";

  const minutes = Math.max(1, Math.round(abs / 60_000));
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.max(1, Math.round(abs / 3_600_000));
  if (hours < 24) return `${hours}h`;

  const days = Math.max(1, Math.round(abs / 86_400_000));
  if (days < 7) return `${days}d`;

  const weeks = Math.max(1, Math.round(days / 7));
  if (days < 60) return `${weeks}w`;

  const months = Math.max(1, Math.round(days / 30));
  if (months < 12) return `${months}mo`;

  const years = Math.max(1, Math.round(days / 365));
  return `${years}y`;
}

export function noteAgePillHtml(updatedAt: number, now = Date.now()): string {
  const iso = formatIso8601(updatedAt);
  const label = formatCompactRelativeTime(updatedAt, now);
  return `<time class="note-age-pill" datetime="${iso}" title="${iso}" data-updated="${updatedAt}">${label}</time>`;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const deltaMs = now - timestamp;
  const future = deltaMs < 0;
  const abs = Math.abs(deltaMs);

  if (abs < 45_000) return future ? "in a moment" : "just now";

  const minutes = Math.round(abs / 60_000);
  if (minutes < 60) return future ? `in ${minutes}m` : `${minutes}m ago`;

  const hours = Math.round(abs / 3_600_000);
  if (hours < 24) return future ? `in ${hours}h` : `${hours}h ago`;

  const days = Math.round(abs / 86_400_000);
  if (days < 30) {
    const unit = days === 1 ? "day" : "days";
    return future ? `in ${days} ${unit}` : `${days} ${unit} ago`;
  }

  const months = Math.round(days / 30);
  if (months < 12) {
    const unit = months === 1 ? "month" : "months";
    return future ? `in ${months} ${unit}` : `${months} ${unit} ago`;
  }

  const years = Math.max(1, Math.round(days / 365));
  const unit = years === 1 ? "year" : "years";
  return future ? `in ${years} ${unit}` : `${years} ${unit} ago`;
}

export function editorTimestampTitle(kind: "Created" | "Updated", timestamp: number): string {
  return `${kind} ${formatIso8601(timestamp)}`;
}

export function editorTimestampsModel(
  createdAt: number,
  updatedAt: number,
  now = Date.now(),
): {
  createdLabel: string;
  updatedLabel: string;
  createdTitle: string;
  updatedTitle: string;
  createdIso: string;
  updatedIso: string;
} {
  const createdIso = formatIso8601(createdAt);
  const updatedIso = formatIso8601(updatedAt);
  return {
    createdLabel: `Created ${formatRelativeTime(createdAt, now)}`,
    updatedLabel: `Updated ${formatRelativeTime(updatedAt, now)}`,
    createdTitle: editorTimestampTitle("Created", createdAt),
    updatedTitle: editorTimestampTitle("Updated", updatedAt),
    createdIso,
    updatedIso,
  };
}

export function editorTimestampsHtml(createdAt: number, updatedAt: number, now = Date.now()): string {
  const model = editorTimestampsModel(createdAt, updatedAt, now);
  return `
    <div class="note-timestamps" data-created="${createdAt}" data-updated="${updatedAt}">
      <time class="note-timestamp" data-kind="created" datetime="${model.createdIso}" title="${model.createdTitle}" data-tooltip="${model.createdTitle}">${model.createdLabel}</time>
      <span class="note-timestamp-sep" aria-hidden="true">·</span>
      <time class="note-timestamp" data-kind="updated" datetime="${model.updatedIso}" title="${model.updatedTitle}" data-tooltip="${model.updatedTitle}">${model.updatedLabel}</time>
    </div>`;
}
