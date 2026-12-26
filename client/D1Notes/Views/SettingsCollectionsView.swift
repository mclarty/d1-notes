import SwiftUI

struct EditCollectionView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let collectionId: String

    @State private var name = ""
    @State private var slug = ""
    @State private var description = ""
    @State private var publicEnabled = false
    @State private var saving = false
    @State private var loaded = false

    var body: some View {
        Form {
            Section {
                LabeledContent("Name") {
                    TextField("Required", text: $name)
                        .multilineTextAlignment(.trailing)
                        .textInputAutocapitalization(.words)
                        .accessibilityIdentifier("collection-name")
                }
                LabeledContent("Slug") {
                    TextField("blog", text: $slug)
                        .multilineTextAlignment(.trailing)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("collection-slug")
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("Description")
                        .foregroundStyle(.secondary)
                    TextField("Optional description", text: $description, axis: .vertical)
                        .lineLimit(2...4)
                        .accessibilityIdentifier("collection-description")
                }
            } header: {
                Text("Details")
            } footer: {
                Text("The slug is used in public collection URLs.")
            }

            Section {
                Toggle("Public subdomain", isOn: $publicEnabled)
                    .accessibilityIdentifier("collection-public")
            } footer: {
                Text("When enabled, published notes in this collection can appear on the public site.")
            }

            if !model.status.isEmpty {
                Section {
                    Text(model.status).foregroundStyle(.red).font(.footnote)
                }
            }
        }
        .navigationTitle(name.isEmpty ? "Collection" : name)
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("edit-collection")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") {
                    Task { await save() }
                }
                .fontWeight(.semibold)
                .disabled(saving || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityIdentifier("collection-save")
            }
        }
        .onAppear(perform: load)
    }

    private func load() {
        guard !loaded, let collection = model.collections.first(where: { $0.id == collectionId }) else { return }
        name = collection.name
        slug = collection.slug
        description = collection.description
        publicEnabled = collection.publicEnabled
        loaded = true
    }

    private func save() async {
        guard var collection = model.collections.first(where: { $0.id == collectionId }) else { return }
        saving = true
        defer { saving = false }
        collection.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        collection.slug = slug.trimmingCharacters(in: .whitespacesAndNewlines)
        collection.description = description.trimmingCharacters(in: .whitespacesAndNewlines)
        collection.publicEnabled = publicEnabled
        do {
            try await model.updateCollection(collection)
            model.status = ""
            dismiss()
        } catch {
            model.status = error.localizedDescription
        }
    }
}

struct NewCollectionView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var slug = ""
    @State private var description = ""
    @State private var publicEnabled = false
    @State private var saving = false

    var body: some View {
        Form {
            Section {
                LabeledContent("Name") {
                    TextField("Required", text: $name)
                        .multilineTextAlignment(.trailing)
                        .textInputAutocapitalization(.words)
                        .accessibilityIdentifier("new-collection-name")
                }
                LabeledContent("Slug") {
                    TextField("Optional", text: $slug)
                        .multilineTextAlignment(.trailing)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("Description")
                        .foregroundStyle(.secondary)
                    TextField("Optional description", text: $description, axis: .vertical)
                        .lineLimit(2...4)
                }
            } header: {
                Text("Details")
            } footer: {
                Text("Leave the slug blank to generate one from the name.")
            }
            Section {
                Toggle("Public subdomain", isOn: $publicEnabled)
            }
            if !model.status.isEmpty {
                Section {
                    Text(model.status).foregroundStyle(.red).font(.footnote)
                }
            }
        }
        .navigationTitle("New Collection")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("new-collection")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Add") {
                    Task { await create() }
                }
                .fontWeight(.semibold)
                .disabled(saving || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityIdentifier("new-collection-save")
            }
        }
    }

    private func create() async {
        saving = true
        defer { saving = false }
        do {
            try await model.createCollection(
                name: name,
                slug: slug.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : slug,
                description: description,
                publicEnabled: publicEnabled
            )
            model.status = ""
            dismiss()
        } catch {
            model.status = error.localizedDescription
        }
    }
}
