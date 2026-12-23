import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTOSAVE_DELAY_MS,
  backupDraft,
  createDebouncedTask,
  createMemoryDraftStore,
  flushPendingDrafts,
  isNetworkFailure,
  markDraftSynced,
  overlayPendingDrafts,
  parseNoteSavedMessage,
  pendingDrafts,
  saveIndicatorLabel,
  shouldApplyRemoteNote,
  type NoteDraft,
} from "../../src/shared/autosave";

function draft(overrides: Partial<NoteDraft> = {}): NoteDraft {
  return {
    id: "note-1",
    collectionId: "col-1",
    title: "Draft",
    markdown: "Hello",
    tags: ["work"],
    shortSlug: "draft",
    updatedAt: 10,
    pending: true,
    isNew: false,
    ...overrides,
  };
}

describe("autosave debounce and flush", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits until typing pauses before saving", async () => {
    vi.useFakeTimers();
    const saves: number[] = [];
    const task = createDebouncedTask(async () => {
      saves.push(Date.now());
    }, AUTOSAVE_DELAY_MS);

    task.schedule();
    await vi.advanceTimersByTimeAsync(400);
    task.schedule();
    await vi.advanceTimersByTimeAsync(999);
    expect(saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(saves).toHaveLength(1);
  });

  it("flushes a pending save immediately", async () => {
    vi.useFakeTimers();
    let saves = 0;
    const task = createDebouncedTask(async () => {
      saves += 1;
    }, AUTOSAVE_DELAY_MS);

    task.schedule();
    expect(task.pending()).toBe(true);
    await task.flush();
    expect(saves).toBe(1);
    expect(task.pending()).toBe(false);
  });

  it("does not save after cancel", async () => {
    vi.useFakeTimers();
    let saves = 0;
    const task = createDebouncedTask(async () => {
      saves += 1;
    }, AUTOSAVE_DELAY_MS);

    task.schedule();
    task.cancel();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(saves).toBe(0);
  });

  it("labels live save states", () => {
    expect(saveIndicatorLabel("unsaved")).toBe("Unsaved changes…");
    expect(saveIndicatorLabel("saving")).toBe("Saving…");
    expect(saveIndicatorLabel("saved")).toBe("Saved");
    expect(saveIndicatorLabel("offline")).toBe("Offline — saved locally");
  });
});

describe("offline draft queue", () => {
  it("backs up drafts and lists only pending writes", async () => {
    const store = createMemoryDraftStore();
    await backupDraft(store, draft({ pending: false }));
    await store.put(draft({ id: "note-2", pending: false, updatedAt: 11 }));
    expect(await pendingDrafts(store)).toEqual([expect.objectContaining({ id: "note-1", pending: true })]);
  });

  it("syncs pending drafts and remaps a newly created note id", async () => {
    const store = createMemoryDraftStore();
    await backupDraft(store, draft({ id: "new", isNew: true, title: "Offline note" }));
    await backupDraft(store, draft({ id: "note-1", markdown: "queued" }));

    const uploaded: string[] = [];
    const result = await flushPendingDrafts(store, async (item) => {
      uploaded.push(item.id);
      return { id: item.id === "new" ? "server-9" : item.id };
    });

    expect(uploaded).toEqual(["new", "note-1"]);
    expect(result).toEqual({ synced: ["server-9", "note-1"], failed: [] });
    expect(await store.get("new")).toBeUndefined();
    expect(await store.get("server-9")).toEqual(expect.objectContaining({ id: "server-9", pending: false, isNew: false }));
    expect(await store.get("note-1")).toEqual(expect.objectContaining({ pending: false, markdown: "queued" }));
  });

  it("keeps failed drafts pending for the next online sync", async () => {
    const store = createMemoryDraftStore();
    await backupDraft(store, draft());
    const result = await flushPendingDrafts(store, async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(result.failed).toEqual(["note-1"]);
    expect(await pendingDrafts(store)).toHaveLength(1);
  });

  it("overlays newer pending drafts onto decrypted notes", () => {
    const notes = overlayPendingDrafts(
      [{ id: "note-1", title: "Server", updatedAt: 5 }],
      [draft({ title: "Local", updatedAt: 9 })],
      (existing, item) => ({ id: item.id, title: item.title, updatedAt: item.updatedAt, previous: existing?.title }),
    );
    expect(notes).toEqual([{ id: "note-1", title: "Local", updatedAt: 9, previous: "Server" }]);
  });

  it("treats fetch failures as offline", () => {
    expect(isNetworkFailure(new TypeError("Failed to fetch"), true)).toBe(true);
    expect(isNetworkFailure(new Error("Short slug already exists"), true)).toBe(false);
    expect(isNetworkFailure(new Error("Save failed"), false)).toBe(true);
  });

  it("marks a draft synced without dropping its contents", async () => {
    const store = createMemoryDraftStore();
    await backupDraft(store, draft());
    await markDraftSynced(store, "note-1");
    expect(await store.get("note-1")).toEqual(expect.objectContaining({ pending: false, title: "Draft" }));
  });
});

describe("cross-window note updates", () => {
  it("does not clobber an editor that is focused or dirty", () => {
    expect(
      shouldApplyRemoteNote({
        remoteNoteId: "note-1",
        selectedNoteId: "note-1",
        editorDirty: true,
        editorFocused: false,
      }),
    ).toBe(false);
    expect(
      shouldApplyRemoteNote({
        remoteNoteId: "note-1",
        selectedNoteId: "note-1",
        editorDirty: false,
        editorFocused: true,
      }),
    ).toBe(false);
    expect(
      shouldApplyRemoteNote({
        remoteNoteId: "note-1",
        selectedNoteId: "note-1",
        editorDirty: false,
        editorFocused: false,
      }),
    ).toBe(true);
  });

  it("parses BroadcastChannel note-saved messages", () => {
    expect(parseNoteSavedMessage({ type: "note-saved", noteId: "abc", updatedAt: 3, source: "win" })).toEqual({
      type: "note-saved",
      noteId: "abc",
      updatedAt: 3,
      source: "win",
    });
    expect(parseNoteSavedMessage({ type: "other" })).toBeNull();
  });
});
