import SwiftUI
import PhotosUI
import UIKit
import UniformTypeIdentifiers

private enum CompactNotesRoute: Hashable {
    case notesList
    case editor
}

/// Keeps the notes search field from hiding the navigation bar, then restores
/// that bar if SwiftUI leaves it hidden after search is cancelled or dismissed.
private struct NotesSearchChromeModifier: ViewModifier {
    @Binding var query: String
    @State private var isPresented = false

    func body(content: Content) -> some View {
        content
            .searchable(text: $query, isPresented: $isPresented, prompt: "Search notes")
            .searchPresentationToolbarBehavior(.avoidHidingContent)
            .toolbar(.visible, for: .navigationBar)
            .background(NavigationBarSearchRestorer(searchPresented: isPresented))
            .onChange(of: isPresented) { _, presented in
                guard !presented else { return }
                NavigationBarSearchRestorer.restoreVisibleNavigationBars()
            }
    }
}

private extension View {
    func notesSearchChrome(query: Binding<String>) -> some View {
        modifier(NotesSearchChromeModifier(query: query))
    }
}

private struct NavigationBarSearchRestorer: UIViewControllerRepresentable {
    var searchPresented: Bool

    func makeUIViewController(context: Context) -> UIViewController {
        UIViewController()
    }

    func updateUIViewController(_ controller: UIViewController, context: Context) {
        guard !searchPresented else { return }
        DispatchQueue.main.async {
            Self.restoreNavigationBar(from: controller)
        }
    }

    static func restoreVisibleNavigationBars() {
        DispatchQueue.main.async {
            for scene in UIApplication.shared.connectedScenes {
                guard let windowScene = scene as? UIWindowScene else { continue }
                for window in windowScene.windows {
                    restoreNavigationBars(in: window.rootViewController)
                }
            }
        }
    }

    private static func restoreNavigationBar(from controller: UIViewController) {
        var current: UIViewController? = controller
        while let candidate = current {
            if let navigation = candidate.navigationController {
                navigation.setNavigationBarHidden(false, animated: false)
                navigation.navigationBar.isHidden = false
                return
            }
            current = candidate.parent
        }
        restoreVisibleNavigationBars()
    }

    private static func restoreNavigationBars(in controller: UIViewController?) {
        guard let controller else { return }
        if let navigation = controller as? UINavigationController {
            navigation.setNavigationBarHidden(false, animated: false)
            navigation.navigationBar.isHidden = false
        }
        if let navigation = controller.navigationController {
            navigation.setNavigationBarHidden(false, animated: false)
            navigation.navigationBar.isHidden = false
        }
        for child in controller.children {
            restoreNavigationBars(in: child)
        }
        restoreNavigationBars(in: controller.presentedViewController)
    }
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
        .notesSearchChrome(query: $model.query)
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
                        onCreateNote: { openNewNote(includingList: false) },
                        onBackToSidebar: { popToSidebar() }
                    )
                    .notesSearchChrome(query: $model.query)
                    .navigationBarBackButtonHidden(false)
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

    private func popToSidebar() {
        if !path.isEmpty {
            path.removeAll()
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
            if !model.status.isEmpty {
                StatusBanner(text: model.status)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
                    .accessibilityIdentifier("collections-refresh-status")
            }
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
                        collectionSidebarLabel(collection, selected: model.selectedCollectionId == collection.id)
                    }
                    .foregroundStyle(model.selectedCollectionId == collection.id ? Color.accentColor : Color.primary)
                    .accessibilityIdentifier("collection-\(collection.id)")
                }
            }
            Section("Tags") {
                if model.allTags.isEmpty {
                    Label("No tags yet", systemImage: "tag")
                        .foregroundStyle(.secondary)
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
        .refreshable {
            await model.refreshCollections()
        }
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
                    .accessibilityIdentifier("settings-button")
            }
        }
    }

    @ViewBuilder
    private func collectionSidebarLabel(_ collection: CollectionRecord, selected: Bool) -> some View {
        HStack(spacing: 12) {
            Image(systemName: collection.publicEnabled ? "globe" : "folder.fill")
                .foregroundStyle(selected ? Color.accentColor : Color.secondary)
                .frame(width: 22)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(collection.name)
                    .font(.body)
                Text(collection.description.isEmpty ? collection.slug : collection.description)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if collection.publicEnabled {
                Text("Public")
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(.quaternary, in: Capsule())
            }
            if showsDisclosure {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
        }
        .contentShape(Rectangle())
        .accessibilityAddTraits(selected ? .isSelected : [])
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
    var onBackToSidebar: (() -> Void)?

    @State private var pendingDelete: DecryptedNote?
    @State private var moreNote: DecryptedNote?
    @State private var shareMarkdown = ""
    @State private var showShare = false
    @State private var attachNoteId: String?
    @State private var photoItem: PhotosPickerItem?
    @State private var importing = false
    @State private var showPhotos = false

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
        .photosPicker(isPresented: $showPhotos, selection: $photoItem, matching: .any(of: [.images, .videos]))
        .onChange(of: photoItem) { _, item in
            Task { await importPhoto(item) }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item]) { result in
            if case .success(let url) = result {
                Task { await importFile(url) }
            }
        }
        .sheet(isPresented: $showShare) {
            ActivityView(items: [shareMarkdown])
        }
        .alert("Delete this note?", isPresented: Binding(
            get: { pendingDelete != nil },
            set: { if !$0 { pendingDelete = nil } }
        )) {
            Button("Delete Note", role: .destructive) {
                guard let note = pendingDelete else { return }
                pendingDelete = nil
                Task { await model.deleteNote(note.id) }
            }
            Button("Cancel", role: .cancel) { pendingDelete = nil }
        } message: {
            Text("This removes the encrypted note from your vault.")
        }
        .confirmationDialog(
            moreNote?.title.isEmpty == false ? moreNote!.title : "Note actions",
            isPresented: Binding(
                get: { moreNote != nil },
                set: { if !$0 { moreNote = nil } }
            ),
            titleVisibility: .visible
        ) {
            if let note = moreNote {
                Button("Copy Markdown") { copyMarkdown(note) }
                Button("Share") { share(note) }
                Button("Print") { printNote(note) }
                Button("Attach Photo or Video") { beginPhotoAttach(note) }
                Button("Attach File") { beginFileAttach(note) }
                ForEach(model.collections.filter { $0.id != note.collectionId }) { collection in
                    Button("Move to \(collection.name)") {
                        Task { await model.moveNote(note.id, to: collection.id) }
                    }
                }
                Button(note.isPublic ? "Unpublish" : "Publish") {
                    Task { await model.togglePublish(noteId: note.id) }
                }
                Button("Delete Note", role: .destructive) { pendingDelete = note }
                Button("Cancel", role: .cancel) { moreNote = nil }
            }
        }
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
            if pageCount > 1 {
                ToolbarItemGroup(placement: .bottomBar) {
                    Button("Previous", systemImage: "chevron.left") { model.listPage = max(1, model.listPage - 1) }
                        .disabled(model.listPage <= 1)
                        .labelStyle(.iconOnly)
                    Spacer()
                    Text("Page \(model.listPage) of \(pageCount)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Next", systemImage: "chevron.right") { model.listPage += 1 }
                        .disabled(model.listPage >= pageCount)
                        .labelStyle(.iconOnly)
                }
            }
        }
    }

    private var compactList: some View {
        List {
            compactSidebarBackRow
            refreshStatusRow
            tagFilterChip
            if model.visibleNotes.isEmpty {
                emptyNotesRow
            }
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
                .modifier(NoteRowActionsModifier(
                    note: note,
                    collections: model.collections,
                    onDelete: { pendingDelete = note },
                    onPublish: { Task { await model.togglePublish(noteId: note.id) } },
                    onMore: { moreNote = note },
                    onCopy: { copyMarkdown(note) },
                    onShare: { share(note) },
                    onPrint: { printNote(note) },
                    onAttachPhoto: { beginPhotoAttach(note) },
                    onAttachFile: { beginFileAttach(note) },
                    onMove: { collectionId in Task { await model.moveNote(note.id, to: collectionId) } }
                ))
            }
        }
        .refreshable {
            await model.refreshNotes()
        }
    }

    private var selectableList: some View {
        List(selection: Binding(
            get: { model.selectedNoteId },
            set: { if let id = $0 { model.selectNote(id) } }
        )) {
            refreshStatusRow
            tagFilterChip
            if model.visibleNotes.isEmpty {
                emptyNotesRow
            }
            ForEach(model.pagedNotes) { note in
                NoteRowView(note: note, dateFormat: model.dateFormat)
                    .tag(note.id)
                    .accessibilityIdentifier("note-\(note.id)")
                    .modifier(NoteRowActionsModifier(
                        note: note,
                        collections: model.collections,
                        onDelete: { pendingDelete = note },
                        onPublish: { Task { await model.togglePublish(noteId: note.id) } },
                        onMore: { moreNote = note },
                        onCopy: { copyMarkdown(note) },
                        onShare: { share(note) },
                        onPrint: { printNote(note) },
                        onAttachPhoto: { beginPhotoAttach(note) },
                        onAttachFile: { beginFileAttach(note) },
                        onMove: { collectionId in Task { await model.moveNote(note.id, to: collectionId) } }
                    ))
            }
        }
        .refreshable {
            await model.refreshNotes()
        }
    }

    @ViewBuilder
    private var compactSidebarBackRow: some View {
        if usesCompactNavigation, let onBackToSidebar {
            Button(action: onBackToSidebar) {
                Label("Collections", systemImage: "chevron.left")
            }
            .accessibilityIdentifier("notes-list-back")
        }
    }

    @ViewBuilder
    private var refreshStatusRow: some View {
        if !model.status.isEmpty {
            StatusBanner(text: model.status)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
                .accessibilityIdentifier("notes-refresh-status")
        }
    }

    private var emptyNotesRow: some View {
        ContentUnavailableView {
            Label(emptyTitle, systemImage: "note.text")
        } description: {
            Text(emptyDescription)
        } actions: {
            Button("New Note") {
                if let onCreateNote {
                    onCreateNote()
                } else {
                    model.startNewNote()
                }
            }
            .buttonStyle(.borderedProminent)
        }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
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

    private var pageCount: Int {
        max(1, Int(ceil(Double(model.visibleNotes.count) / Double(notesPageSize))))
    }

    private var emptyTitle: String {
        if !model.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "No matching notes" }
        if model.selectedTag != nil { return "No notes with this tag" }
        return "No notes yet"
    }

    private var emptyDescription: String {
        if !model.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "Try a different search, or create a new note."
        }
        if model.selectedTag != nil {
            return "Clear the tag filter or create a note with this tag."
        }
        return "Create a note to start writing."
    }

    private func copyMarkdown(_ note: DecryptedNote) {
        UIPasteboard.general.string = model.exportMarkdown(for: note)
        moreNote = nil
    }

    private func share(_ note: DecryptedNote) {
        shareMarkdown = model.exportMarkdown(for: note)
        moreNote = nil
        showShare = true
    }

    private func printNote(_ note: DecryptedNote) {
        moreNote = nil
        let markdown = model.exportMarkdown(for: note)
        let formatter = UIMarkupTextPrintFormatter(markupText: "<pre>\(markdown)</pre>")
        let controller = UIPrintInteractionController.shared
        controller.printFormatter = formatter
        controller.present(animated: true)
    }

    private func beginPhotoAttach(_ note: DecryptedNote) {
        model.selectNote(note.id)
        attachNoteId = note.id
        moreNote = nil
        showPhotos = true
    }

    private func beginFileAttach(_ note: DecryptedNote) {
        model.selectNote(note.id)
        attachNoteId = note.id
        moreNote = nil
        importing = true
    }

    private func importPhoto(_ item: PhotosPickerItem?) async {
        guard attachNoteId != nil, let item else { return }
        if let data = try? await item.loadTransferable(type: Data.self) {
            await model.attach(data: data, filename: "photo.jpg", contentType: "image/jpeg")
        }
        photoItem = nil
        attachNoteId = nil
    }

    private func importFile(_ url: URL) async {
        guard attachNoteId != nil else { return }
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { return }
        let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        await model.attach(data: data, filename: url.lastPathComponent, contentType: type)
        attachNoteId = nil
    }
}

private struct NoteRowActionsModifier: ViewModifier {
    let note: DecryptedNote
    let collections: [CollectionRecord]
    var onDelete: () -> Void
    var onPublish: () -> Void
    var onMore: () -> Void
    var onCopy: () -> Void
    var onShare: () -> Void
    var onPrint: () -> Void
    var onAttachPhoto: () -> Void
    var onAttachFile: () -> Void
    var onMove: (String) -> Void

    func body(content: Content) -> some View {
        content
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                Button(role: .destructive, action: onDelete) {
                    Label("Delete", systemImage: "trash")
                }
                .accessibilityIdentifier("note-swipe-delete-\(note.id)")
                Button(action: onPublish) {
                    Label(note.isPublic ? "Unpublish" : "Publish", systemImage: "globe")
                }
                .tint(.blue)
                .accessibilityIdentifier("note-swipe-publish-\(note.id)")
                Button(action: onMore) {
                    Label("More", systemImage: "ellipsis")
                }
                .tint(.gray)
                .accessibilityIdentifier("note-swipe-more-\(note.id)")
            }
            .contextMenu {
                Button("Copy Markdown", systemImage: "doc.on.doc", action: onCopy)
                Button("Share", systemImage: "square.and.arrow.up", action: onShare)
                Button("Print", systemImage: "printer", action: onPrint)
                Button("Attach Photo or Video", systemImage: "paperclip", action: onAttachPhoto)
                Button("Attach File", systemImage: "folder", action: onAttachFile)
                Menu("Move to") {
                    ForEach(collections.filter { $0.id != note.collectionId }) { collection in
                        Button(collection.name) { onMove(collection.id) }
                    }
                }
                Button(note.isPublic ? "Unpublish" : "Publish", systemImage: "globe", action: onPublish)
                Button("Delete Note", systemImage: "trash", role: .destructive, action: onDelete)
            }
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
