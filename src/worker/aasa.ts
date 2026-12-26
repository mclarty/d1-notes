import { appleAppSiteAssociation, isAppleAppSiteAssociationPath, parseIosAppIds } from "../shared/aasa";

export function handleAppleAppSiteAssociation(request: Request, env: Env): Response | null {
  const url = new URL(request.url);
  if (!isAppleAppSiteAssociationPath(url.pathname)) return null;

  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Not found", { status: 404 });
  }

  const appIds = parseIosAppIds(env.IOS_APP_ID);
  if (appIds.length === 0) {
    return new Response("Not found", { status: 404 });
  }

  const body = JSON.stringify(appleAppSiteAssociation(appIds));
  return new Response(method === "HEAD" ? null : body, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
