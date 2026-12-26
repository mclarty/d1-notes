import Foundation

enum UITesting {
    static var isEnabled: Bool {
        #if DEBUG
        ProcessInfo.processInfo.arguments.contains("-UITesting")
        #else
        false
        #endif
    }
}
