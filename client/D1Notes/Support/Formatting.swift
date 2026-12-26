import Foundation

enum Formatting {
    static func compactRelative(_ timestamp: Double, now: Double = Date().timeIntervalSince1970 * 1000) -> String {
        let abs = Swift.abs(now - timestamp)
        if abs < 45_000 { return "now" }
        let minutes = max(1, Int((abs / 60_000).rounded()))
        if minutes < 60 { return "\(minutes)m" }
        let hours = max(1, Int((abs / 3_600_000).rounded()))
        if hours < 24 { return "\(hours)h" }
        let days = max(1, Int((abs / 86_400_000).rounded()))
        if days < 7 { return "\(days)d" }
        if days < 60 { return "\(max(1, Int((Double(days) / 7).rounded())))w" }
        let months = max(1, Int((Double(days) / 30).rounded()))
        if months < 12 { return "\(months)mo" }
        return "\(max(1, Int((Double(days) / 365).rounded())))y"
    }

    static func relative(_ timestamp: Double, now: Double = Date().timeIntervalSince1970 * 1000) -> String {
        let delta = now - timestamp
        let future = delta < 0
        let abs = Swift.abs(delta)
        if abs < 45_000 { return future ? "in a moment" : "just now" }
        let minutes = Int((abs / 60_000).rounded())
        if minutes < 60 { return future ? "in \(minutes)m" : "\(minutes)m ago" }
        let hours = Int((abs / 3_600_000).rounded())
        if hours < 24 { return future ? "in \(hours)h" : "\(hours)h ago" }
        let days = Int((abs / 86_400_000).rounded())
        if days < 30 {
            let unit = days == 1 ? "day" : "days"
            return future ? "in \(days) \(unit)" : "\(days) \(unit) ago"
        }
        let months = Int((Double(days) / 30).rounded())
        if months < 12 {
            let unit = months == 1 ? "month" : "months"
            return future ? "in \(months) \(unit)" : "\(months) \(unit) ago"
        }
        let years = max(1, Int((Double(days) / 365).rounded()))
        let unit = years == 1 ? "year" : "years"
        return future ? "in \(years) \(unit)" : "\(years) \(unit) ago"
    }

    static func displayDate(_ timestamp: Double, preference: DateFormatPreference) -> String {
        let date = Date(timeIntervalSince1970: timestamp / 1000)
        if preference == .locale {
            return date.formatted(date: .abbreviated, time: .omitted)
        }
        let comps = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", comps.year ?? 0, comps.month ?? 0, comps.day ?? 0)
    }

    static func displayDateTime(_ timestamp: Double, preference: DateFormatPreference) -> String {
        let date = Date(timeIntervalSince1970: timestamp / 1000)
        return "\(displayDate(timestamp, preference: preference)) \(date.formatted(date: .omitted, time: .shortened))"
    }

    static func iso8601(_ timestamp: Double) -> String {
        ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: timestamp / 1000))
    }

    static func excerpt(_ markdown: String, max: Int = 90) -> String {
        markdown
            .replacingOccurrences(of: "```[\\s\\S]*?```", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "`([^`]+)`", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "!\\[[^\\]]*\\]\\([^)]+\\)", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\\[([^\\]]+)\\]\\([^)]+\\)", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "^#{1,6}\\s+", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .prefix(max)
            .description
    }

    static func markdownForExport(title: String, markdown: String) -> String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Untitled" : title.trimmingCharacters(in: .whitespacesAndNewlines)
        let heading = markdown.trimmingCharacters(in: .whitespacesAndNewlines)
        if heading.hasPrefix("# \(trimmed)") {
            return heading.trimmingCharacters(in: .newlines) + "\n"
        }
        let cleaned = markdown.trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? "# \(trimmed)\n" : "# \(trimmed)\n\n\(cleaned)\n"
    }

    static func parseTags(_ raw: String) -> [String] {
        var seen = Set<String>()
        var tags: [String] = []
        for part in raw.split(whereSeparator: { $0 == "," || $0.isWhitespace }) {
            let tag = part.trimmingCharacters(in: CharacterSet(charactersIn: "#, "))
            guard !tag.isEmpty else { continue }
            let key = tag.lowercased()
            if seen.insert(key).inserted { tags.append(String(tag)) }
        }
        return tags
    }

    static func attachmentMarkdown(filename: String, id: String, contentType: String) -> String {
        let safe = filename.replacingOccurrences(of: "[", with: "").replacingOccurrences(of: "]", with: "")
        return contentType.hasPrefix("image/")
            ? "![\(safe)](/api/attachments/\(id))"
            : "[\(safe)](/api/attachments/\(id))"
    }

    static func parseEnrollURL(_ url: URL) -> (token: String, wrapKey: String?)? {
        let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let items = components?.queryItems ?? []
        let pathToken = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")) == "enroll"
            ? items.first(where: { $0.name == "token" })?.value
            : nil
        let queryToken = items.first(where: { $0.name == "enroll" })?.value
        let token = (pathToken ?? queryToken)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !token.isEmpty else { return nil }
        let fragment = components?.fragment ?? url.fragment ?? ""
        let wrap = URLComponents(string: "?\(fragment)")?.queryItems?.first(where: { $0.name == "k" })?.value
        return (token, wrap)
    }
}
