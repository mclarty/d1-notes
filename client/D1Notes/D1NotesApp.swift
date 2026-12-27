import SwiftUI

@main
struct D1NotesApp: App {
    @Environment(\.scenePhase) private var scenePhase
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
                .onChange(of: scenePhase) { _, phase in
                    model.handleScenePhase(phase)
                }
                .task {
                    model.handleScenePhase(scenePhase)
                }
        }
    }
}
