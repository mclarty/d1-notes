import SwiftUI

@main
struct D1NotesApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .preferredColorScheme(model.preferredColorScheme)
                .onOpenURL { url in
                    if let parsed = Formatting.parseEnrollURL(url) {
                        model.enrollToken = parsed.token
                        model.enrollWrapKey = parsed.wrapKey
                    }
                }
        }
    }
}
