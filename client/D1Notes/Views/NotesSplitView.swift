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
                Button("All notes") {
                    model.selectedCollectionId = "all"
                    model.listPage = 1
                }
                ForEach(model.collections) { collection in
                    Button(collection.name) {
                        model.selectedCollectionId = collection.id
                        model.listPage = 1
                    }
                }
            }
            Section("Tags") {
                if model.allTags.isEmpty {
                    Text("No tags yet.").foregroundStyle(.secondary)
                }
                ForEach(model.allTags, id: \.self) { tag in
                    Button("#\(tag)") {
                        model.selectedTag = model.selectedTag == tag ? nil : tag
                        model.listPage = 1
                    }
                    .foregroundStyle(model.selectedTag == tag ? Color.accentColor : Color.primary)
                }
            }
        }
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
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(note.title.isEmpty ? "Untitled" : note.title).font(.headline)
                        Spacer()
                        Text(Formatting.compactRelative(note.updatedAt))
                            .font(.caption)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(.quaternary, in: Capsule())
                    }
                    Text(Formatting.excerpt(note.markdown)).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                    Text(Formatting.displayDate(note.updatedAt, preference: model.dateFormat))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .tag(note.id)
            }
        }
        .navigationTitle(listTitle)
        .toolbar {
            ToolbarItemGroup(placement: .bottomBar) {
                Button("Prev") { model.listPage = max(1, model.listPage - 1) }
                    .disabled(model.listPage <= 1)
                Spacer()
                Text("Page \(model.listPage)")
                    .font(.caption)
                Spacer()
                Button("Next") { model.listPage += 1 }
                    .disabled(model.listPage * notesPageSize >= model.visibleNotes.count)
            }
        }
        .overlay {
            if model.visibleNotes.isEmpty {
                ContentUnavailableView("No notes yet", systemImage: "note.text")
            }
        }
    }

    private var listTitle: String {
        if model.selectedCollectionId == "all" { return "All notes" }
        return model.collections.first(where: { $0.id == model.selectedCollectionId })?.name ?? "Notes"
    }
}
