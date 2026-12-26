import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

struct NoteEditorView: View {
    @Environment(AppModel.self) private var model
    @State private var photoItem: PhotosPickerItem?
    @State private var importing = false
    @State private var shareMarkdown = ""
    @State private var showShare = false
    @State private var previewAttachment: PreviewFile?
    @State private var confirmDelete = false

    var body: some View {
        @Bindable var model = model
        Group {
            if model.selectedNoteId == nil {
                ContentUnavailableView("Select a note", systemImage: "note.text", description: Text("Private notes stay encrypted in D1. Search runs locally after decrypt."))
            } else {
                Form {
                    Section {
                        TextField("Title", text: $model.draftTitle)
                            .font(.title2.weight(.semibold))
                            .accessibilityIdentifier("note-title")
                            .onChange(of: model.draftTitle) { _, _ in model.markDirty() }
                        Picker("Collection", selection: $model.draftCollectionId) {
                            ForEach(model.collections) { collection in
                                Text(collection.name).tag(collection.id)
                            }
                        }
                        .onChange(of: model.draftCollectionId) { _, _ in model.markDirty() }
                        LabeledContent("Short URL") {
                            TextField("Optional", text: $model.draftSlug)
                                .multilineTextAlignment(.trailing)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .onChange(of: model.draftSlug) { _, _ in model.markDirty() }
                        }
                    }
                    Section("Tags") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack {
                                ForEach(model.draftTags, id: \.self) { tag in
                                    Button {
                                        model.draftTags.removeAll { $0 == tag }
                                        model.markDirty()
                                    } label: {
                                        Text("#\(tag)  ×")
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 4)
                                            .background(.quaternary, in: Capsule())
                                    }
                                }
                            }
                        }
                        TextField("Add a tag", text: $model.tagInput)
                            .onSubmit { commitTag() }
                    }
                    Section {
                        LiveMarkdownEditor(
                            markdown: $model.draftMarkdown,
                            onChange: { model.markDirty() },
                            onOpenURL: { url in
                                openEditorURL(url)
                            }
                        )
                        .frame(minHeight: 280)
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    if let selected = model.selectedNoteId, selected != "new", let note = model.decrypted[selected] {
                        Section {
                            LabeledContent("Created", value: Formatting.relative(note.createdAt))
                            LabeledContent("Updated", value: Formatting.relative(note.updatedAt))
                        }
                    }
                    if !saveLabel.isEmpty {
                        Section {
                            Text(saveLabel)
                                .foregroundStyle(.secondary)
                                .accessibilityIdentifier("save-status")
                        }
                    }
                    if !model.status.isEmpty {
                        Text(model.status).foregroundStyle(.red)
                    }
                }
                .scrollDismissesKeyboard(.interactively)
                .navigationTitle(model.draftTitle.isEmpty ? "Untitled" : model.draftTitle)
                .navigationBarTitleDisplayMode(.inline)
                .accessibilityIdentifier("note-editor")
                .toolbar { editorToolbar }
                .photosPicker(isPresented: .constant(false), selection: $photoItem)
                .fileImporter(isPresented: $importing, allowedContentTypes: [.item]) { result in
                    if case .success(let url) = result {
                        Task { await importFile(url) }
                    }
                }
                .sheet(isPresented: $showShare) {
                    ActivityView(items: [shareMarkdown])
                }
                .sheet(item: $previewAttachment) { file in
                    AttachmentPreview(file: file)
                }
                .confirmationDialog("Delete this note?", isPresented: $confirmDelete, titleVisibility: .visible) {
                    Button("Delete Note", role: .destructive) {
                        Task { await model.deleteSelectedNote() }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("This removes the encrypted note from your vault.")
                }
            }
        }
    }

    @ToolbarContentBuilder
    private var editorToolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            PhotosPicker(selection: $photoItem, matching: .any(of: [.images, .videos])) {
                Image(systemName: "paperclip")
            }
            .accessibilityLabel("Attach photo or video")
            .onChange(of: photoItem) { _, item in
                Task { await importPhoto(item) }
            }
            Menu {
                Button("Attach File", systemImage: "folder") { importing = true }
                Divider()
                Button("Copy Markdown", systemImage: "doc.on.doc") {
                    UIPasteboard.general.string = Formatting.markdownForExport(title: model.draftTitle, markdown: model.draftMarkdown)
                }
                Button("Share", systemImage: "square.and.arrow.up") {
                    shareMarkdown = Formatting.markdownForExport(title: model.draftTitle, markdown: model.draftMarkdown)
                    showShare = true
                }
                Button("Print", systemImage: "printer") { printNote() }
                Divider()
                Button(
                    model.notes.first(where: { $0.id == model.selectedNoteId })?.isPublic == true ? "Unpublish" : "Publish",
                    systemImage: "globe"
                ) {
                    Task { await model.togglePublish() }
                }
                Button("Delete Note", systemImage: "trash", role: .destructive) {
                    confirmDelete = true
                }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
            .accessibilityLabel("Note actions")
            .accessibilityIdentifier("note-actions")
        }
    }

    private var saveLabel: String {
        switch model.saveState {
        case .unsaved: return "Unsaved changes…"
        case .saving: return "Saving…"
        case .saved: return "Saved"
        case .offline: return "Offline draft"
        case .idle: return ""
        }
    }

    private func commitTag() {
        let incoming = Formatting.parseTags(model.tagInput)
        for tag in incoming where !model.draftTags.contains(where: { $0.lowercased() == tag.lowercased() }) {
            model.draftTags.append(tag)
        }
        model.tagInput = ""
        model.markDirty()
    }

    private func importPhoto(_ item: PhotosPickerItem?) async {
        guard let item else { return }
        if let data = try? await item.loadTransferable(type: Data.self) {
            await model.attach(data: data, filename: "photo.jpg", contentType: "image/jpeg")
        }
    }

    private func importFile(_ url: URL) async {
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { return }
        let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        await model.attach(data: data, filename: url.lastPathComponent, contentType: type)
    }

    private func printNote() {
        let markdown = Formatting.markdownForExport(title: model.draftTitle, markdown: model.draftMarkdown)
        let formatter = UIMarkupTextPrintFormatter(markupText: "<pre>\(markdown)</pre>")
        let controller = UIPrintInteractionController.shared
        controller.printFormatter = formatter
        controller.present(animated: true)
    }

    private func openEditorURL(_ url: URL) {
        if let id = attachmentID(from: url) {
            Task {
                if let file = try? await model.downloadAttachment(id: id) {
                    previewAttachment = PreviewFile(data: file.data, filename: file.filename, contentType: file.contentType)
                }
            }
            return
        }
        UIApplication.shared.open(url)
    }

    private func attachmentID(from url: URL) -> String? {
        let path = url.path.isEmpty ? url.absoluteString : url.path
        guard let range = path.range(of: "/api/attachments/") else { return nil }
        let id = String(path[range.upperBound...]).split(separator: "/").first.map(String.init) ?? ""
        return id.isEmpty ? nil : id
    }
}

struct ActivityView: UIViewControllerRepresentable {
    var items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

struct PreviewFile: Identifiable {
    var id = UUID()
    var data: Data
    var filename: String
    var contentType: String
}

struct AttachmentPreview: View {
    let file: PreviewFile
    var body: some View {
        NavigationStack {
            Group {
                if file.contentType.hasPrefix("image/"), let image = UIImage(data: file.data) {
                    Image(uiImage: image).resizable().scaledToFit()
                } else {
                    Text(file.filename)
                }
            }
            .navigationTitle(file.filename)
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    ShareLink(item: temporaryURL())
                }
            }
        }
    }

    private func temporaryURL() -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(file.filename)
        try? file.data.write(to: url)
        return url
    }
}
