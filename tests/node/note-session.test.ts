import { describe, expect, it } from "vitest";
import {
  captureNoteDraft,
  editorBindingMatches,
  NoteSwitchSession,
  persistTargetId,
  shouldAcceptEditorChange,
  noteListExcerpt,
  shouldPersistDraft,
  type NoteRecordSnapshot,
} from "../../src/shared/note-session";

function note(id: string, title: string, markdown: string, updatedAt = 10): NoteRecordSnapshot {
  return {
    id,
    collectionId: "paper-trail",
    title,
    markdown,
    tags: ["receipt"],
    shortSlug: null,
    updatedAt,
  };
}

describe("note edit binding", () => {
  it("captures the immutable note id at edit time", () => {
    const draft = captureNoteDraft("note-a", {
      collectionId: "paper-trail",
      title: "A",
      markdown: "Alpha",
      tags: ["receipt"],
      shortSlug: null,
    }, 42);
    expect(persistTargetId(draft)).toBe("note-a");
    expect(draft.markdown).toBe("Alpha");
  });

  it("refuses to treat a mismatched editor binding as the selected note", () => {
    expect(editorBindingMatches("note-a", "note-b")).toBe(false);
    expect(
      shouldAcceptEditorChange({
        hydrating: false,
        boundNoteId: "note-a",
        selectedNoteId: "note-b",
        next: { collectionId: "paper-trail", title: "A", markdown: "Alpha", tags: [], shortSlug: null },
        baseline: { collectionId: "paper-trail", title: "B", markdown: "Bravo", tags: [], shortSlug: null },
      }),
    ).toBe(false);
  });

  it("does not persist hydration or unchanged content", () => {
    const baseline = { collectionId: "paper-trail", title: "A", markdown: "Alpha", tags: ["receipt"], shortSlug: null };
    const draft = captureNoteDraft("note-a", baseline, 99);
    expect(shouldPersistDraft(draft, baseline, false)).toBe(false);
    expect(shouldPersistDraft(draft, baseline, true)).toBe(false);
    expect(
      shouldAcceptEditorChange({
        hydrating: true,
        boundNoteId: "note-a",
        selectedNoteId: "note-a",
        next: { ...baseline, markdown: "Alpha\n" },
        baseline,
      }),
    ).toBe(false);
  });
});

describe("rapid note switching", () => {
  function sessionWithThreeNotes() {
    const session = new NoteSwitchSession();
    session.seed(note("note-a", "Note A", "Alpha content", 1));
    session.seed(note("note-b", "Note B", "Bravo content", 2));
    session.seed(note("note-c", "Note C", "Charlie content", 3));
    return session;
  }

  it("never PUTs or bumps updatedAt when switching untouched notes", () => {
    const session = sessionWithThreeNotes();
    session.select("note-a");
    session.select("note-b");
    session.select("note-c");
    session.select("note-a");
    expect(session.puts).toEqual([]);
    expect(session.notes.get("note-a")?.updatedAt).toBe(1);
    expect(session.notes.get("note-b")?.updatedAt).toBe(2);
    expect(session.notes.get("note-c")?.updatedAt).toBe(3);
    expect(session.notes.get("note-a")?.markdown).toBe("Alpha content");
    expect(session.notes.get("note-b")?.markdown).toBe("Bravo content");
    expect(session.notes.get("note-c")?.markdown).toBe("Charlie content");
  });

  it("never writes Note A content onto Note B while switching A to B to C", () => {
    const session = sessionWithThreeNotes();
    session.select("note-a");
    session.edit({ markdown: "Alpha edited" });
    session.select("note-b");
    expect(session.editor?.markdown).toBe("Bravo content");
    session.select("note-c");
    expect(session.editor?.markdown).toBe("Charlie content");
    session.flushPending();

    expect(session.puts).toEqual([
      expect.objectContaining({ id: "note-a", markdown: "Alpha edited" }),
    ]);
    expect(session.notes.get("note-a")?.markdown).toBe("Alpha edited");
    expect(session.notes.get("note-b")?.markdown).toBe("Bravo content");
    expect(session.notes.get("note-c")?.markdown).toBe("Charlie content");
    expect(session.puts.some((put) => put.id === "note-b" && put.markdown.includes("Alpha"))).toBe(false);
  });

  it("ignores a stale DOM sync from the previous note after selection changes", () => {
    const session = sessionWithThreeNotes();
    session.select("note-a");
    session.select("note-b");
    const accepted = session.syncFromEditorDom("note-a", {
      collectionId: "paper-trail",
      title: "Note A",
      markdown: "Alpha content",
      tags: ["receipt"],
      shortSlug: null,
    });
    expect(accepted).toBe(false);
    session.flushPending();
    expect(session.notes.get("note-b")?.markdown).toBe("Bravo content");
    expect(session.puts).toEqual([]);
  });

  it("saves each edited note only to its own id during rapid edited switches", () => {
    const session = sessionWithThreeNotes();
    session.select("note-a");
    session.edit({ title: "Note A edited" });
    session.select("note-b");
    session.edit({ markdown: "Bravo edited" });
    session.select("note-c");
    session.edit({ markdown: "Charlie edited" });
    session.flushPending();

    expect(session.puts.map((put) => put.id)).toEqual(["note-a", "note-b", "note-c"]);
    expect(session.notes.get("note-a")).toEqual(expect.objectContaining({ title: "Note A edited", markdown: "Alpha content" }));
    expect(session.notes.get("note-b")).toEqual(expect.objectContaining({ markdown: "Bravo edited" }));
    expect(session.notes.get("note-c")).toEqual(expect.objectContaining({ markdown: "Charlie edited" }));
  });
});

describe("note list excerpts", () => {
  it("strips common Markdown markers from list previews", () => {
    expect(noteListExcerpt("# Agenda\n\nDiscuss **roadmap** and budget.")).toBe("Agenda Discuss roadmap and budget.");
    expect(noteListExcerpt("- milk\n- eggs\n- coffee")).toBe("milk eggs coffee");
    expect(noteListExcerpt("Agenda <br /> Discuss roadmap.")).toBe("Agenda Discuss roadmap.");
    expect(noteListExcerpt("milk \\- eggs \\- coffee")).toBe("milk - eggs - coffee");
  });
});

describe("large note lists", () => {
  it("switches across 700 notes without saving untouched notes", () => {
    const session = new NoteSwitchSession();
    for (let i = 0; i < 700; i++) {
      session.seed(note(`note-${i}`, `Receipt ${i}`, `Body ${i}`, i + 1));
    }
    const started = performance.now();
    for (let i = 0; i < 700; i++) session.select(`note-${i}`);
    const elapsed = performance.now() - started;
    expect(session.puts).toEqual([]);
    expect(session.selectedNoteId).toBe("note-699");
    expect(session.editor?.markdown).toBe("Body 699");
    expect(elapsed).toBeLessThan(100);
  });
});
