export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, "").replace(/,+$/g, "").trim();
}

export function parseCommittedTags(value: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const part of value.split(",")) {
    const tag = normalizeTag(part);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export function formatCommittedTags(tags: string[]): string {
  return parseCommittedTags(tags.join(", ")).join(", ");
}

export function tagsEqual(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

export function addTagToList(tags: string[], raw: string): string[] {
  const incoming = splitTagInput(raw);
  if (!incoming.length) return tags;
  const next = [...tags];
  const seen = new Set(tags.map((tag) => tag.toLowerCase()));
  for (const tag of incoming) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(tag);
  }
  return next;
}

export function removeTagFromList(tags: string[], raw: string): string[] {
  const key = normalizeTag(raw).toLowerCase();
  if (!key) return tags;
  return tags.filter((tag) => tag.toLowerCase() !== key);
}

export function nextSelectedTag(current: string | null, tapped: string): string | null {
  return current === tapped ? null : tapped;
}

export function splitTagInput(raw: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,\s]+/)) {
    const tag = normalizeTag(part);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export function consumeTagDelimiters(value: string): { committed: string[]; remainder: string } {
  if (!/[,\s]/.test(value)) return { committed: [], remainder: value };
  const endsWithDelimiter = /[,\s]$/.test(value);
  const parts = value.split(/[,\s]+/);
  const remainder = endsWithDelimiter ? "" : (parts.pop() ?? "");
  return { committed: splitTagInput(parts.join(" ")), remainder };
}
