export function parseIosAppIds(value: string | undefined): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const part of value.split(",")) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export function appleAppSiteAssociation(appIds: string[]) {
  return {
    webcredentials: { apps: appIds },
    applinks: {
      apps: [] as string[],
      details: appIds.map((appID) => ({
        appID,
        paths: ["/enroll", "/enroll/*"],
      })),
    },
  };
}

export function isAppleAppSiteAssociationPath(pathname: string): boolean {
  return pathname === "/.well-known/apple-app-site-association" || pathname === "/apple-app-site-association";
}
