import Foundation

enum MarkdownTableAlignment: String, Equatable {
    case none
    case left
    case center
    case right
}

struct MarkdownTableCell: Equatable {
    var raw: String
    var range: NSRange
}

struct MarkdownTableRow: Equatable {
    var cells: [MarkdownTableCell]
    var range: NSRange
    var isHeader: Bool
    var isDelimiter: Bool
}

struct MarkdownTable: Equatable {
    var range: NSRange
    var header: MarkdownTableRow
    var delimiter: MarkdownTableRow
    var alignments: [MarkdownTableAlignment]
    var rows: [MarkdownTableRow]

    var columnCount: Int {
        max(header.cells.count, alignments.count, 1)
    }

    func contains(utf16Offset: Int) -> Bool {
        utf16Offset >= range.location && utf16Offset <= range.location + range.length
    }

    func normalizedCells(for row: MarkdownTableRow) -> [MarkdownTableCell] {
        var cells = Array(row.cells.prefix(columnCount))
        while cells.count < columnCount {
            cells.append(MarkdownTableCell(raw: "", range: NSRange(location: row.range.location + row.range.length, length: 0)))
        }
        return cells
    }
}

enum MarkdownTableParser {
    static func tables(in markdown: String) -> [MarkdownTable] {
        let ns = markdown as NSString
        var tables: [MarkdownTable] = []
        var location = 0
        var fence: (marker: unichar, length: Int)?
        var pendingHeader: (line: String, range: NSRange)?

        while location <= ns.length {
            if location == ns.length { break }
            let remaining = NSRange(location: location, length: ns.length - location)
            let newline = ns.range(of: "\n", options: [], range: remaining)
            let lineEnd = newline.location == NSNotFound ? ns.length : newline.location
            var lineRange = NSRange(location: location, length: lineEnd - location)
            if lineRange.length > 0, ns.character(at: lineRange.location + lineRange.length - 1) == 0x0D {
                lineRange.length -= 1
            }
            let line = ns.substring(with: lineRange)

            if let open = fence {
                pendingHeader = nil
                if isClosingFence(line, marker: open.marker, length: open.length) {
                    fence = nil
                }
            } else if let open = openingFence(line) {
                fence = open
                pendingHeader = nil
            } else if line.trimmingCharacters(in: .whitespaces).isEmpty {
                pendingHeader = nil
            } else if isDelimiterRow(line), let header = pendingHeader, looksLikeTableHeader(header.line) {
                let headerCells = splitCells(header.line, lineStart: header.range.location)
                let delimiterCells = splitCells(line, lineStart: lineRange.location)
                if headerCells.count == delimiterCells.count, !headerCells.isEmpty {
                    var body: [MarkdownTableRow] = []
                    var cursor = newline.location == NSNotFound ? ns.length : newline.location + 1
                    var tableEnd = lineEnd
                    while cursor < ns.length {
                        let rest = NSRange(location: cursor, length: ns.length - cursor)
                        let nextBreak = ns.range(of: "\n", options: [], range: rest)
                        let bodyEnd = nextBreak.location == NSNotFound ? ns.length : nextBreak.location
                        var bodyRange = NSRange(location: cursor, length: bodyEnd - cursor)
                        if bodyRange.length > 0, ns.character(at: bodyRange.location + bodyRange.length - 1) == 0x0D {
                            bodyRange.length -= 1
                        }
                        let bodyLine = ns.substring(with: bodyRange)
                        if bodyLine.trimmingCharacters(in: .whitespaces).isEmpty { break }
                        if openingFence(bodyLine) != nil { break }
                        if isBlockInterrupt(bodyLine) { break }
                        body.append(
                            MarkdownTableRow(
                                cells: splitCells(bodyLine, lineStart: bodyRange.location),
                                range: bodyRange,
                                isHeader: false,
                                isDelimiter: false
                            )
                        )
                        tableEnd = bodyEnd
                        if nextBreak.location == NSNotFound { break }
                        cursor = nextBreak.location + 1
                    }
                    let tableRange = NSRange(location: header.range.location, length: tableEnd - header.range.location)
                    tables.append(
                        MarkdownTable(
                            range: tableRange,
                            header: MarkdownTableRow(cells: headerCells, range: header.range, isHeader: true, isDelimiter: false),
                            delimiter: MarkdownTableRow(cells: delimiterCells, range: lineRange, isHeader: false, isDelimiter: true),
                            alignments: delimiterCells.map { alignment(from: $0.raw) },
                            rows: body
                        )
                    )
                    pendingHeader = nil
                    if tableEnd >= ns.length { break }
                    location = tableEnd
                    if location < ns.length, ns.character(at: location) == 0x0A {
                        location += 1
                    }
                    continue
                } else {
                    pendingHeader = looksLikeTableHeader(line) ? (line, lineRange) : nil
                }
            } else if looksLikeTableHeader(line) {
                pendingHeader = (line, lineRange)
            } else {
                pendingHeader = nil
            }

            if newline.location == NSNotFound { break }
            location = newline.location + 1
        }

        return tables
    }

    static func table(at utf16Offset: Int, in markdown: String) -> MarkdownTable? {
        tables(in: markdown).first { $0.contains(utf16Offset: utf16Offset) }
    }

    static func splitCells(_ line: String, lineStart: Int) -> [MarkdownTableCell] {
        let ns = line as NSString
        var cells: [MarkdownTableCell] = []
        var start = 0
        var index = 0
        var leadingPipe = false

        let leadingSpaces = countLeadingSpaces(ns)
        if leadingSpaces < ns.length, ns.character(at: leadingSpaces) == 0x7C {
            leadingPipe = true
            start = leadingSpaces + 1
            index = start
        }

        while index < ns.length {
            let character = ns.character(at: index)
            if character == 0x7C, !isEscaped(ns, at: index) {
                cells.append(makeCell(ns, start: start, end: index, lineStart: lineStart))
                start = index + 1
            }
            index += 1
        }

        let trailing = ns.substring(from: start)
        let trailingTrimmed = trailing.trimmingCharacters(in: .whitespaces)
        if trailingTrimmed.isEmpty, leadingPipe || !cells.isEmpty {
            // Trailing pipe closes the last cell; do not append an extra empty column.
        } else {
            cells.append(makeCell(ns, start: start, end: ns.length, lineStart: lineStart))
        }
        return cells
    }

    static func unescapePipes(_ value: String) -> String {
        value.replacingOccurrences(of: "\\|", with: "|")
    }

    private static func makeCell(_ ns: NSString, start: Int, end: Int, lineStart: Int) -> MarkdownTableCell {
        var contentStart = start
        var contentEnd = end
        while contentStart < contentEnd, isSpace(ns.character(at: contentStart)) { contentStart += 1 }
        while contentEnd > contentStart, isSpace(ns.character(at: contentEnd - 1)) { contentEnd -= 1 }
        let raw = unescapePipes(ns.substring(with: NSRange(location: contentStart, length: contentEnd - contentStart)))
        return MarkdownTableCell(
            raw: raw,
            range: NSRange(location: lineStart + contentStart, length: contentEnd - contentStart)
        )
    }

    private static func looksLikeTableHeader(_ line: String) -> Bool {
        containsUnescapedPipe(line)
    }

    private static func isDelimiterRow(_ line: String) -> Bool {
        let cells = splitCells(line, lineStart: 0)
        guard !cells.isEmpty, containsUnescapedPipe(line) else { return false }
        return cells.allSatisfy { isDelimiterCell($0.raw) }
    }

    private static func isDelimiterCell(_ raw: String) -> Bool {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return false }
        var index = trimmed.startIndex
        if trimmed[index] == ":" { index = trimmed.index(after: index) }
        var hyphens = 0
        while index < trimmed.endIndex, trimmed[index] == "-" {
            hyphens += 1
            index = trimmed.index(after: index)
        }
        guard hyphens >= 1 else { return false }
        if index < trimmed.endIndex, trimmed[index] == ":" {
            index = trimmed.index(after: index)
        }
        return index == trimmed.endIndex
    }

    private static func alignment(from raw: String) -> MarkdownTableAlignment {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        let leading = trimmed.hasPrefix(":")
        let trailing = trimmed.hasSuffix(":")
        if leading && trailing { return .center }
        if trailing { return .right }
        if leading { return .left }
        return .none
    }

    private static func isBlockInterrupt(_ line: String) -> Bool {
        let scalars = Array(line.utf16)
        let start = countLeadingSpaces(scalars, from: 0, max: 3)
        guard start < scalars.count else { return false }
        if scalars[start] == 0x23 { return true } // #
        if scalars[start] == 0x3E { return true } // >
        if isHorizontalRule(line) { return true }
        return false
    }

    private static func containsUnescapedPipe(_ line: String) -> Bool {
        let ns = line as NSString
        var index = 0
        while index < ns.length {
            if ns.character(at: index) == 0x7C, !isEscaped(ns, at: index) {
                return true
            }
            index += 1
        }
        return false
    }

    private static func isEscaped(_ ns: NSString, at index: Int) -> Bool {
        var slashes = 0
        var cursor = index - 1
        while cursor >= 0, ns.character(at: cursor) == 0x5C {
            slashes += 1
            cursor -= 1
        }
        return slashes % 2 == 1
    }

    private static func openingFence(_ line: String) -> (marker: unichar, length: Int)? {
        let scalars = Array(line.utf16)
        let start = countLeadingSpaces(scalars, from: 0, max: 3)
        guard start < scalars.count else { return nil }
        let marker = scalars[start]
        guard marker == 0x60 || marker == 0x7E else { return nil }
        var length = 0
        while start + length < scalars.count, scalars[start + length] == marker { length += 1 }
        return length >= 3 ? (marker, length) : nil
    }

    private static func isClosingFence(_ line: String, marker: unichar, length: Int) -> Bool {
        let scalars = Array(line.utf16)
        let start = countLeadingSpaces(scalars, from: 0, max: 3)
        var count = 0
        while start + count < scalars.count, scalars[start + count] == marker { count += 1 }
        guard count >= length else { return false }
        return scalars[(start + count)...].allSatisfy(isSpace)
    }

    private static func isHorizontalRule(_ line: String) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.count >= 3 else { return false }
        let chars = Array(trimmed.utf16).filter { !isSpace($0) }
        guard chars.count >= 3 else { return false }
        let first = chars[0]
        guard first == 0x2D || first == 0x2A || first == 0x5F else { return false }
        return chars.allSatisfy { $0 == first }
    }

    private static func countLeadingSpaces(_ ns: NSString) -> Int {
        var count = 0
        while count < ns.length, isSpace(ns.character(at: count)), count < 3 {
            count += 1
        }
        return count
    }

    private static func countLeadingSpaces(_ scalars: [unichar], from start: Int, max: Int) -> Int {
        var count = 0
        while start + count < scalars.count, isSpace(scalars[start + count]), count < max {
            count += 1
        }
        return count
    }

    private static func isSpace(_ value: unichar) -> Bool {
        value == 0x20 || value == 0x09
    }
}
