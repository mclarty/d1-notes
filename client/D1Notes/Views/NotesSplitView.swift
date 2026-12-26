import SwiftUI
import UniformTypeIdentifiers
import PhotosUI

struct NotesSplitView: View {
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

struct SidebarView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            Section("Collections") {
                Button {
                    model.selectedCollectionId = "all"
                    model.listPage = 1
                } label: {
                    Label("All notes", systemImage: "tray.full")
                }
                .foregroundStyle(model.selectedCollectionId == "all" ? Color.accentColor : Color.primary)
                ForEach(model.collections) { collection in
                    Button {
                        model.selectedCollectionId = collection.id
                        model.listPage = 1
                    } label: {
                        Label(collection.name, systemImage: "folder")
                    }
                    .foregroundStyle(model.selectedCollectionId == collection.id ? Color.accentColor : Color.primary)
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
                    } label: {
                        Label("#\(tag)", systemImage: "tag")
                    }
                    .foregroundStyle(model.selectedTag == tag ? Color.accentColor : Color.primary)
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(model.settings.appName)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("New Note", systemImage: "square.and.pencil") { model.startNewNote() }
            }
            ToolbarItem(placement: .automatic) {
                Button("Settings", systemImage: "gearshape") { model.showingSettings = true }
            }
        }
    }
}

struct NoteListView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List(selection: Binding(
            get: { model.selectedNoteId },
            set: { if let id = $0 { model.selectNote(id) } }
        )) {
            if let tag = model.selectedTag {
                Button {
                    model.selectedTag = nil
                } label: {
                    Label("#\(tag)", systemImage: "xmark.circle.fill")
                }
            }
            ForEach(model.pagedNotes) { note in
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
                    Text(Formatting.displayDate(note.updatedAt, preference: model.dateFormat))
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                .padding(.vertical, 4)
                .tag(note.id)
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(listTitle)
        .toolbar {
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

    private var listTitle: String {
        if model.selectedCollectionId == "all" { return "All notes" }
        return model.collections.first(where: { $0.id == model.selectedCollectionId })?.name ?? "Notes"
    }
}
