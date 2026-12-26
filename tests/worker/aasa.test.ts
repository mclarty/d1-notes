import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

const APP = "https://notes.example.com";
const AASA_PATHS = ["/.well-known/apple-app-site-association", "/apple-app-site-association"];
const APP_ID = "TEAMID.com.example.d1notes";

function expectedAasa(appIds: string[]) {
  return {
    webcredentials: { apps: appIds },
    applinks: {
      apps: [],
      details: appIds.map((appID) => ({
        appID,
        paths: ["/enroll", "/enroll/*"],
      })),
    },
  };
}

function setIosAppId(value: string) {
  (env as unknown as { IOS_APP_ID: string }).IOS_APP_ID = value;
}

describe("Apple App Site Association", () => {
  const originalAppId = env.IOS_APP_ID ?? "";

  afterEach(() => {
    setIosAppId(originalAppId);
  });

  it("returns 404 when IOS_APP_ID is unset or empty", async () => {
    setIosAppId("");
    for (const path of AASA_PATHS) {
      const response = await exports.default.fetch(`${APP}${path}`);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("webcredentials");
    }

    setIosAppId("   ");
    const blank = await exports.default.fetch(`${APP}/.well-known/apple-app-site-association`);
    expect(blank.status).toBe(404);
  });

  it("serves AASA JSON before the SPA fallback when IOS_APP_ID is configured", async () => {
    setIosAppId(APP_ID);
    for (const path of AASA_PATHS) {
      const response = await exports.default.fetch(`${APP}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
      expect(await response.json()).toEqual(expectedAasa([APP_ID]));
    }
  });

  it("accepts comma-separated IOS_APP_ID values", async () => {
    setIosAppId(" TEAMID.com.example.d1notes, TEAMID.com.example.d1notes.beta ");
    const response = await exports.default.fetch(`${APP}/.well-known/apple-app-site-association`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(
      expectedAasa(["TEAMID.com.example.d1notes", "TEAMID.com.example.d1notes.beta"]),
    );
  });
});
