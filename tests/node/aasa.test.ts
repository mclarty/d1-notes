import { describe, expect, it } from "vitest";
import { appleAppSiteAssociation, parseIosAppIds } from "../../src/shared/aasa";

describe("IOS_APP_ID parsing", () => {
  it("returns no IDs for unset or empty values", () => {
    expect(parseIosAppIds(undefined)).toEqual([]);
    expect(parseIosAppIds("")).toEqual([]);
    expect(parseIosAppIds("  ,  ")).toEqual([]);
  });

  it("splits comma-separated IDs and drops duplicates", () => {
    expect(parseIosAppIds(" TEAMID.com.example.d1notes, TEAMID.com.example.d1notes , OTHER.com.example.app ")).toEqual([
      "TEAMID.com.example.d1notes",
      "OTHER.com.example.app",
    ]);
  });

  it("builds the AASA document for each app ID", () => {
    expect(appleAppSiteAssociation(["TEAMID.com.example.d1notes"])).toEqual({
      webcredentials: { apps: ["TEAMID.com.example.d1notes"] },
      applinks: {
        apps: [],
        details: [{ appID: "TEAMID.com.example.d1notes", paths: ["/enroll", "/enroll/*"] }],
      },
    });
  });
});
