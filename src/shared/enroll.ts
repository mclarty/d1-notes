export const ENROLL_TTL_MS = 10 * 60 * 1000;
export const ENROLL_QUERY_PARAM = "enroll";
export const ENROLL_PATH = "/enroll";

export interface EnrollLocation {
  token: string;
  wrapKey: string | null;
}

export function parseEnrollLocation(url: { pathname: string; search: string; hash: string }): EnrollLocation | null {
  const params = new URLSearchParams(url.search.startsWith("?") ? url.search.slice(1) : url.search);
  const pathToken = url.pathname.replace(/\/+$/, "") === ENROLL_PATH ? params.get("token")?.trim() || "" : "";
  const queryToken = params.get(ENROLL_QUERY_PARAM)?.trim() || "";
  const token = pathToken || queryToken;
  if (!token) return null;
  const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  const hashParams = new URLSearchParams(hash);
  const wrapKey = hashParams.get("k")?.trim() || null;
  return { token, wrapKey };
}

export function buildEnrollUrl(origin: string, token: string, wrapKey: string): string {
  const base = origin.replace(/\/$/, "");
  return `${base}${ENROLL_PATH}?token=${encodeURIComponent(token)}#k=${encodeURIComponent(wrapKey)}`;
}

export function enrollmentIsActive(
  row: { expires_at: number; used_at: number | null; revoked_at: number | null },
  now: number,
): boolean {
  return !row.used_at && !row.revoked_at && row.expires_at > now;
}
