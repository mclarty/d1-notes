import { describe, expect, it } from "vitest";
import {
  DEFAULT_DATE_FORMAT,
  editorTimestampTitle,
  editorTimestampsHtml,
  editorTimestampsModel,
  formatCompactRelativeTime,
  formatDisplayDate,
  formatIso8601,
  formatLocalIsoDate,
  formatRelativeTime,
  formatUtcIsoDate,
  noteAgePillHtml,
  parseDateFormatPreference,
  readDateFormatPreference,
  writeDateFormatPreference,
} from "../../src/shared/dates";

function localTimestamp(
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0,
  second = 0,
): number {
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

describe("date format preference", () => {
  it("defaults to YYYY-MM-DD", () => {
    expect(DEFAULT_DATE_FORMAT).toBe("iso");
    expect(parseDateFormatPreference(null)).toBe("iso");
    expect(parseDateFormatPreference("nope")).toBe("iso");
    expect(parseDateFormatPreference("locale")).toBe("locale");
  });

  it("persists the chosen format in storage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    expect(readDateFormatPreference(storage)).toBe("iso");
    writeDateFormatPreference("locale", storage);
    expect(readDateFormatPreference(storage)).toBe("locale");
    writeDateFormatPreference("iso", storage);
    expect(readDateFormatPreference(storage)).toBe("iso");
  });
});

describe("display date formatting", () => {
  it("formats the local calendar date as YYYY-MM-DD", () => {
    const timestamp = localTimestamp(2026, 12, 23, 23, 30, 0);
    expect(formatLocalIsoDate(timestamp)).toBe("2026-12-23");
    expect(formatDisplayDate(timestamp, "iso")).toBe("2026-12-23");
  });

  it("keeps a late local evening on the same calendar day", () => {
    const timestamp = localTimestamp(2026, 1, 1, 0, 15, 0);
    expect(formatLocalIsoDate(timestamp)).toBe("2026-01-01");
    const late = localTimestamp(2026, 12, 31, 23, 45, 0);
    expect(formatLocalIsoDate(late)).toBe("2026-12-31");
  });

  it("formats locale short dates when that preference is selected", () => {
    const timestamp = localTimestamp(2026, 12, 23, 10, 8, 0);
    expect(formatDisplayDate(timestamp, "locale", "en-US")).toBe("Dec 23, 2026");
  });

  it("formats public UTC dates as YYYY-MM-DD", () => {
    expect(formatUtcIsoDate(Date.UTC(2026, 11, 23, 16, 8, 0))).toBe("2026-12-23");
  });
});

describe("relative time formatting", () => {
  const now = localTimestamp(2026, 12, 23, 16, 8, 0);

  it("renders compact relative labels", () => {
    expect(formatRelativeTime(now - 10_000, now)).toBe("just now");
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe("5m ago");
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(formatRelativeTime(now - 3 * 86_400_000, now)).toBe("3 days ago");
    expect(formatRelativeTime(now - 86_400_000, now)).toBe("1 day ago");
  });
});

describe("compact relative time pills", () => {
  const now = localTimestamp(2026, 12, 23, 16, 8, 0);

  it("uses short units for note list pills", () => {
    expect(formatCompactRelativeTime(now - 10_000, now)).toBe("now");
    expect(formatCompactRelativeTime(now - 2 * 60_000, now)).toBe("2m");
    expect(formatCompactRelativeTime(now - 3 * 3_600_000, now)).toBe("3h");
    expect(formatCompactRelativeTime(now - 5 * 86_400_000, now)).toBe("5d");
    expect(formatCompactRelativeTime(now - 6 * 7 * 86_400_000, now)).toBe("6w");
    expect(formatCompactRelativeTime(now - 90 * 86_400_000, now)).toBe("3mo");
    expect(formatCompactRelativeTime(now - 365 * 86_400_000, now)).toBe("1y");
  });

  it("puts the ISO 8601 timestamp on the pill hover title", () => {
    const updatedAt = localTimestamp(2026, 12, 23, 10, 8, 0);
    const html = noteAgePillHtml(updatedAt, now);
    const iso = formatIso8601(updatedAt);
    expect(html).toContain(`title="${iso}"`);
    expect(html).toContain(`datetime="${iso}"`);
    expect(html).toContain(">6h<");
  });
});

describe("ISO 8601 tooltip values", () => {
  it("includes the local offset in ISO 8601 form", () => {
    const timestamp = localTimestamp(2026, 12, 23, 10, 8, 0);
    const iso = formatIso8601(timestamp);
    expect(iso).toMatch(/^2026-12-23T10:08:00[+-]\d{2}:\d{2}$/);
    expect(editorTimestampTitle("Created", timestamp)).toBe(`Created ${iso}`);
    expect(editorTimestampTitle("Updated", timestamp)).toBe(`Updated ${iso}`);
  });

  it("builds editor labels and tooltip titles from created and updated timestamps", () => {
    const createdAt = localTimestamp(2026, 12, 20, 9, 0, 0);
    const updatedAt = localTimestamp(2026, 12, 23, 16, 8, 0);
    const now = updatedAt + 5_000;
    const model = editorTimestampsModel(createdAt, updatedAt, now);
    expect(model.createdLabel).toBe("Created 3 days ago");
    expect(model.updatedLabel).toBe("Updated just now");
    expect(model.createdTitle).toBe(`Created ${formatIso8601(createdAt)}`);
    expect(model.updatedTitle).toBe(`Updated ${formatIso8601(updatedAt)}`);
    expect(model.createdIso).toBe(formatIso8601(createdAt));
    expect(model.updatedIso).toBe(formatIso8601(updatedAt));

    const html = editorTimestampsHtml(createdAt, updatedAt, now);
    expect(html).toContain(`title="${model.createdTitle}"`);
    expect(html).toContain(`title="${model.updatedTitle}"`);
    expect(html).toContain(`data-tooltip="${model.createdTitle}"`);
    expect(html).toContain(`data-tooltip="${model.updatedTitle}"`);
    expect(html).toContain(`datetime="${model.createdIso}"`);
    expect(html).toContain("Created 3 days ago");
    expect(html).toContain("Updated just now");
  });
});
