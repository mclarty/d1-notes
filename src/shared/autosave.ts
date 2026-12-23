export const AUTOSAVE_DELAY_MS = 1000;
export const NOTES_CHANNEL_NAME = "d1-notes";

export type SaveIndicator = "idle" | "unsaved" | "saving" | "saved" | "offline";

export interface NoteDraft {
  id: string;
  collectionId: string;
  title: string;
  markdown: string;
  tags: string[];
  shortSlug: string | null;
  updatedAt: number;
  pending: boolean;
  isNew: boolean;
}

export interface DraftStore {
  put(draft: NoteDraft): Promise<void>;
  get(id: string): Promise<NoteDraft | undefined>;
  list(): Promise<NoteDraft[]>;
  delete(id: string): Promise<void>;
}

export interface DebouncedTask {
  schedule(): void;
  flush(): Promise<void>;
  cancel(): void;
  pending(): boolean;
}

export interface NoteSavedMessage {
  type: "note-saved";
  noteId: string;
  updatedAt: number;
  source: string;
}

export function saveIndicatorLabel(state: SaveIndicator): string {
  switch (state) {
    case "unsaved":
      return "Unsaved changes…";
    case "saving":
      return "Saving…";
    case "saved":
      return "Saved";
    case "offline":
      return "Offline — saved locally";
    default:
      return "";
  }
}

export function createDebouncedTask(run: () => Promise<void>, delayMs = AUTOSAVE_DELAY_MS): DebouncedTask {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let queued = false;

  const execute = async (): Promise<void> => {
    timer = null;
    if (inFlight) {
      queued = true;
      await inFlight;
      if (!queued) return;
      queued = false;
    }
    const current = run().finally(() => {
      if (inFlight === current) inFlight = null;
    });
    inFlight = current;
    await current;
    if (queued) {
      queued = false;
      await execute();
    }
  };

  return {
    schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void execute();
      }, delayMs);
    },
    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        await execute();
        return;
      }
      if (inFlight) {
        queued = true;
        await inFlight;
        if (queued) {
          queued = false;
          await execute();
        }
      }
    },
    cancel() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      queued = false;
    },
    pending() {
      return timer !== null || inFlight !== null || queued;
    },
  };
}

export function createMemoryDraftStore(initial: NoteDraft[] = []): DraftStore {
  const drafts = new Map(initial.map((draft) => [draft.id, { ...draft, tags: [...draft.tags] }]));
  return {
    async put(draft) {
      drafts.set(draft.id, { ...draft, tags: [...draft.tags] });
    },
    async get(id) {
      const draft = drafts.get(id);
      return draft ? { ...draft, tags: [...draft.tags] } : undefined;
    },
    async list() {
      return [...drafts.values()].map((draft) => ({ ...draft, tags: [...draft.tags] }));
    },
    async delete(id) {
      drafts.delete(id);
    },
  };
}

export async function backupDraft(store: DraftStore, draft: NoteDraft): Promise<NoteDraft> {
  const pending: NoteDraft = { ...draft, tags: [...draft.tags], pending: true };
  await store.put(pending);
  return pending;
}

export async function markDraftSynced(store: DraftStore, id: string, nextId = id): Promise<void> {
  const existing = await store.get(id);
  if (!existing) return;
  if (nextId !== id) await store.delete(id);
  await store.put({ ...existing, id: nextId, pending: false, isNew: false });
}

export async function pendingDrafts(store: DraftStore): Promise<NoteDraft[]> {
  return (await store.list()).filter((draft) => draft.pending).sort((a, b) => a.updatedAt - b.updatedAt);
}

export async function flushPendingDrafts(
  store: DraftStore,
  upload: (draft: NoteDraft) => Promise<{ id: string }>,
): Promise<{ synced: string[]; failed: string[] }> {
  const synced: string[] = [];
  const failed: string[] = [];
  for (const draft of await pendingDrafts(store)) {
    try {
      const result = await upload(draft);
      await markDraftSynced(store, draft.id, result.id);
      synced.push(result.id);
    } catch {
      failed.push(draft.id);
    }
  }
  return { synced, failed };
}

export function isNetworkFailure(error: unknown, online = true): boolean {
  if (!online) return true;
  if (error instanceof TypeError) return true;
  if (error instanceof Error && /failed to fetch|networkerror|offline|load failed/i.test(error.message)) return true;
  return false;
}

export function overlayPendingDrafts<T extends { id: string; updatedAt: number }>(
  notes: T[],
  drafts: NoteDraft[],
  apply: (note: T | undefined, draft: NoteDraft) => T,
): T[] {
  const byId = new Map(notes.map((note) => [note.id, note]));
  for (const draft of drafts) {
    if (!draft.pending || draft.isNew || draft.id === "new") continue;
    const existing = byId.get(draft.id);
    if (!existing || draft.updatedAt >= existing.updatedAt) {
      byId.set(draft.id, apply(existing, draft));
    }
  }
  return [...byId.values()];
}

export function shouldApplyRemoteNote(options: {
  remoteNoteId: string;
  selectedNoteId: string | null;
  editorDirty: boolean;
  editorFocused: boolean;
}): boolean {
  if (options.selectedNoteId !== options.remoteNoteId) return false;
  if (options.editorDirty || options.editorFocused) return false;
  return true;
}

export function parseNoteSavedMessage(data: unknown): NoteSavedMessage | null {
  if (!data || typeof data !== "object") return null;
  const message = data as Partial<NoteSavedMessage>;
  if (message.type !== "note-saved") return null;
  if (typeof message.noteId !== "string" || !message.noteId) return null;
  if (typeof message.updatedAt !== "number") return null;
  if (typeof message.source !== "string") return null;
  return {
    type: "note-saved",
    noteId: message.noteId,
    updatedAt: message.updatedAt,
    source: message.source,
  };
}
