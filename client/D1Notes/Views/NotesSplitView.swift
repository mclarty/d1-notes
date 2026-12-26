import SwiftUI

private enum CompactNotesRoute: Hashable {
    case notesList
    case editor
}

struct NotesSplitView: View {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    var body: some View {
        if horizontalSizeClass == .compact {
            CompactNotesView()
        } else {
            RegularNotesSplitView()
        }
    }
}

private struct RegularNotesSplitView: View {
    @Environment(AppModel.self) private var model
    @State private var columnVisibility = NavigationSplitViewVisibility.all

    var body: some View {
        @Bindable var model = model
        NavigationSplitView(columnVisibility: $columnVisibility) {
            SidebarView()
        } content: {
            NoteListView()
        } detail: {
            NoteEditorView()
        }
        .navigationSplitViewStyle(.balanced)
        .searchable(text: $model.query, prompt: "Search notes")
        .sheet(isPresented: $model.showingSettings) {
            SettingsView()
        }
    }
}

private struct CompactNotesView: View {
    @Environment(AppModel.self) private var model
    @State private var path: [CompactNotesRoute] = []

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $path) {
            SidebarView(
                showsDisclosure: true,
                onSelectCollection: { showNotesList() },
                onSelectTag: { showNotesList() },
                onCreateNote: { openNewNote(includingList: true) }
            )
            .navigationDestination(for: CompactNotesRoute.self) { route in
                switch route {
                case .notesList:
                    NoteListView(
                        usesCompactNavigation: true,
                        onSelectNote: { path.append(.editor) },
                        onCreateNote: { openNewNote(includingList: false) }
                    )
                    .searchable(text: $model.query, prompt: "Search notes")
                case .editor:
                    NoteEditorView()
                }
            }
        }
        .sheet(isPresented: $model.showingSettings) {
            SettingsView()
        }
    }

    private func showNotesList() {
        if path.last != .notesList {
            path.append(.notesList)
        }
    }

    private func openNewNote(includingList: Bool) {
        model.startNewNote()
        if includingList, path.last != .notesList {
            path.append(.notesList)
        }
        if path.last != .editor {
            path.append(.editor)
        }
    }
}

struct SidebarView: View {
    @Environment(AppModel.self) private var model
    var showsDisclosure = false
    var onSelectCollection: (() -> Void)?
    var onSelectTag: (() -> Void)?
    var onCreateNote: (() -> Void)?

    var body: some View {
        List {
            Section("Collections") {
                Button {
                    model.selectedCollectionId = "all"
                    model.listPage = 1
                    onSelectCollection?()
                } label: {
                    sidebarLabel("All notes", systemImage: "tray.full", selected: model.selectedCollectionId == "all")
                }
                .foregroundStyle(model.selectedCollectionId == "all" ? Color.accentColor : Color.primary)
                .accessibilityIdentifier("collection-all")
                ForEach(model.collections) { collection in
                    Button {
                        model.selectedCollectionId = collection.id
                        model.listPage = 1
                        onSelectCollection?()
                    } label: {
                        sidebarLabel(collection.name, systemImage: "folder", selected: model.selectedCollectionId == collection.id)
                    }
                    .foregroundStyle(model.selectedCollectionId == collection.id ? Color.accentColor : Color.primary)
                    .accessibilityIdentifier("collection-\(collection.id)")
                }
            }
            Section("Tags") {
                if model.allTags.isEmpty {
                    Text("No tags yet.").foregroundStyle(.secondary)
                }
                ForEach(model.allTags, id: \.self) { tag in
                    Button {
                        model.selectedTag = model.selectedTag == tag ? nil : tag
                        model.listPage = 1
                        onSelectTag?()
                    } label: {
                        sidebarLabel("#\(tag)", systemImage: "tag", selected: model.selectedTag == tag)
                    }
                    .foregroundStyle(model.selectedTag == tag ? Color.accentColor : Color.primary)
                    .accessibilityIdentifier("tag-\(tag)")
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(model.settings.appName)
        .accessibilityIdentifier("collections-sidebar")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("New Note", systemImage: "square.and.pencil") {
                    if let onCreateNote {
                        onCreateNote()
                    } else {
                        model.startNewNote()
                    }
                }
                .accessibilityIdentifier("new-note")
            }
            ToolbarItem(placement: .automatic) {
                Button("Settings", systemImage: "gearshape") { model.showingSettings = true }
            }
        }
    }

    @ViewBuilder
    private func sidebarLabel(_ title: String, systemImage: String, selected: Bool) -> some View {
        HStack {
            Label(title, systemImage: systemImage)
            if showsDisclosure {
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
        }
        .contentShape(Rectangle())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct NoteListView: View {
    @Environment(AppModel.self) private var model
    var usesCompactNavigation = false
    var onSelectNote: (() -> Void)?
    var onCreateNote: (() -> Void)?

    var body: some View {
        Group {
            if usesCompactNavigation {
                compactList
            } else {
                selectableList
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(listTitle)
        .accessibilityIdentifier("notes-list")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("New Note", systemImage: "square.and.pencil") {
                    if let onCreateNote {
                        onCreateNote()
                    } else {
                        model.startNewNote()
                    }
                }
                .accessibilityIdentifier("new-note")
            }
            ToolbarItemGroup(placement: .bottomBar) {
                Button("Prev") { model.listPage = max(1, model.listPage - 1) }
                    .disabled(model.listPage <= 1)
                Spacer()
                Text("Page \(model.listPage)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
                Button("Next") { model.listPage += 1 }
                    .disabled(model.listPage * notesPageSize >= model.visibleNotes.count)
            }
        }
        .overlay {
            if model.visibleNotes.isEmpty {
                ContentUnavailableView("No notes yet", systemImage: "note.text", description: Text("Create a note to start writing."))
            }
        }
    }

    private var compactList: some View {
        List {
            tagFilterChip
            ForEach(model.pagedNotes) { note in
                Button {
                    model.selectNote(note.id)
                    onSelectNote?()
                } label: {
                    NoteRowView(note: note, dateFormat: model.dateFormat)
                }
                .foregroundStyle(.primary)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("note-\(note.id)")
            }
        }
    }

    private var selectableList: some View {
        List(selection: Binding(
            get: { model.selectedNoteId },
            set: { if let id = $0 { model.selectNote(id) } }
        )) {
            tagFilterChip
            ForEach(model.pagedNotes) { note in
                NoteRowView(note: note, dateFormat: model.dateFormat)
                    .tag(note.id)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("note-\(note.id)")
            }
        }
    }

    @ViewBuilder
    private var tagFilterChip: some View {
        if let tag = model.selectedTag {
            Button {
                model.selectedTag = nil
            } label: {
                Label("#\(tag)", systemImage: "xmark.circle.fill")
            }
        }
    }

    private var listTitle: String {
        if model.selectedCollectionId == "all" { return "All notes" }
        return model.collections.first(where: { $0.id == model.selectedCollectionId })?.name ?? "Notes"
    }
}

private struct NoteRowView: View {
    let note: DecryptedNote
    let dateFormat: DateFormatPreference

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(note.title.isEmpty ? "Untitled" : note.title)
                    .font(.headline)
                    .lineLimit(1)
                Spacer(minLength: 8)
                Text(Formatting.compactRelative(note.updatedAt))
                    .font(.caption.weight(.medium))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(.quaternary, in: Capsule())
            }
            Text(Formatting.excerpt(note.markdown))
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            Text(Formatting.displayDate(note.updatedAt, preference: dateFormat))
                .font(.caption)
                .foregroundStyle(.tertiary)
        }
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }
}
