import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_HOSTNAME,
  DEFAULT_APP_NAME,
  DEFAULT_BASE_DOMAIN,
  resolveWorkerConfig,
} from "../../src/shared/config";
import { defaultInstanceSettings, normalizeInstanceSettings } from "../../src/shared/instance";
import { isInitializedOwner } from "../../src/shared/instance";

describe("worker env config", () => {
  it("falls back to public placeholder hostnames and app name", () => {
    expect(resolveWorkerConfig({})).toEqual({
      appName: DEFAULT_APP_NAME,
      appHostname: DEFAULT_APP_HOSTNAME,
      baseDomain: DEFAULT_BASE_DOMAIN,
    });
  });

  it("reads deployment-specific Worker vars", () => {
    expect(
      resolveWorkerConfig({
        APP_NAME: "Field Notes",
        APP_HOSTNAME: "Notes.Example.COM",
        BASE_DOMAIN: "Example.COM",
      }),
    ).toEqual({
      appName: "Field Notes",
      appHostname: "notes.example.com",
      baseDomain: "example.com",
    });
  });
});

describe("instance settings", () => {
  it("normalizes first-run defaults", () => {
    expect(defaultInstanceSettings("Field Notes").appName).toBe("Field Notes");
    expect(
      normalizeInstanceSettings({
        appName: "  Desk Notes  ",
        displayName: "  Ada  ",
        dateFormat: "locale",
        theme: "dark",
        publicNotesEnabled: false,
        defaultCollectionName: "Inbox",
      }),
    ).toEqual({
      appName: "Desk Notes",
      displayName: "Ada",
      dateFormat: "locale",
      theme: "dark",
      publicNotesEnabled: false,
      defaultCollectionName: "Inbox",
    });
  });

  it("treats an existing owner row as an initialized deployment", () => {
    expect(isInitializedOwner(null)).toBe(false);
    expect(isInitializedOwner({ id: "owner" })).toBe(true);
  });
});
