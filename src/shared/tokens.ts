import { bytesToBase64Url, randomBytes, sha256Hex } from "./bytes";
import type { TokenScope } from "./types";

export const TOKEN_PREFIX = "d1n_";

export function mintApiToken(): string {
  return `${TOKEN_PREFIX}${bytesToBase64Url(randomBytes(32))}`;
}

export async function hashApiToken(token: string): Promise<string> {
  return sha256Hex(token);
}

export function parseScopes(value: string): TokenScope[] {
  const parsed = JSON.parse(value) as string[];
  return parsed.filter((scope): scope is TokenScope => scope === "read" || scope === "write");
}

export function tokenAllows(scopes: TokenScope[], needed: TokenScope): boolean {
  return scopes.includes(needed);
}

export function tokenAllowsCollection(collectionIds: string[] | null, collectionId: string): boolean {
  if (!collectionIds || collectionIds.length === 0) return true;
  return collectionIds.includes(collectionId);
}
