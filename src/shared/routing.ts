export const RESERVED_SUBDOMAINS = new Set([
  "www",
  "notes",
  "app",
  "api",
  "mail",
  "cdn",
  "static",
  "assets",
]);

export const RESERVED_APP_PATHS = new Set([
  "api",
  "assets",
  "icons",
  "share",
  "login",
  "setup",
  "settings",
  "unlock",
  "enroll",
  "manifest.webmanifest",
  "sw.js",
  "favicon.ico",
  "apple-touch-icon.png",
  "robots.txt",
]);

export type HostRoute =
  | { kind: "app" }
  | { kind: "collection"; slug: string }
  | { kind: "unknown" };

export function hostnameOnly(hostHeader: string): string {
  return hostHeader.split(":")[0]!.trim().toLowerCase();
}

export function parseHost(hostname: string, appHostname: string, baseDomain: string): HostRoute {
  const host = hostnameOnly(hostname);
  const app = appHostname.toLowerCase();
  const base = baseDomain.toLowerCase();

  if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost")) {
    const localSub = host.endsWith(".localhost") ? host.slice(0, -".localhost".length) : "";
    if (localSub && !localSub.includes(".") && !RESERVED_SUBDOMAINS.has(localSub)) {
      return { kind: "collection", slug: localSub };
    }
    return { kind: "app" };
  }

  if (host === app) return { kind: "app" };

  if (host.endsWith(`.${base}`)) {
    const sub = host.slice(0, -(base.length + 1));
    if (sub && !sub.includes(".") && !RESERVED_SUBDOMAINS.has(sub)) {
      return { kind: "collection", slug: sub };
    }
  }

  return { kind: "unknown" };
}

export function firstPathSegment(pathname: string): string {
  return pathname.replace(/^\/+/, "").split("/")[0] ?? "";
}

export function isReservedAppPath(pathname: string): boolean {
  if (pathname === "/" || pathname === "") return true;
  const first = firstPathSegment(pathname);
  if (RESERVED_APP_PATHS.has(first)) return true;
  if (pathname.startsWith("/assets/")) return true;
  if (pathname.startsWith("/icons/")) return true;
  return false;
}

export function isPublicShortSlug(pathname: string): boolean {
  const parts = pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (parts.length !== 1) return false;
  const slug = parts[0]!;
  if (RESERVED_APP_PATHS.has(slug)) return false;
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(slug);
}

export function normalizeSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

export function isValidCollectionSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(slug) && !RESERVED_SUBDOMAINS.has(slug);
}

export function isValidShortSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(slug) && !RESERVED_APP_PATHS.has(slug);
}
