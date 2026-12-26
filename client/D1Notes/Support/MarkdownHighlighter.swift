import UIKit

enum MarkdownTokenKind: String, Equatable, Hashable {
    case heading
    case headingMarker
    case bold
    case italic
    case strikethrough
    case inlineCode
    case inlineCodeMarker
    case codeFence
    case codeBlock
    case blockquote
    case blockquoteMarker
    case listMarker
    case checkbox
    case link
    case linkMarker
    case horizontalRule
    case syntax
}

struct MarkdownToken: Equatable {
    var kind: MarkdownTokenKind
    var range: NSRange
}

struct MarkdownCheckbox: Equatable {
    var range: NSRange
    var checked: Bool
}

struct MarkdownLinkHit: Equatable {
    var range: NSRange
    var url: URL
}

enum MarkdownHighlighter {
    struct Theme {
        var bodyFont: UIFont
        var textColor: UIColor
        var markerColor: UIColor
        var secondaryColor: UIColor
        var linkColor: UIColor
        var codeBackground: UIColor
        var codeBlockBackground: UIColor
        var quoteColor: UIColor
        var headingFonts: [UIFont]

        static func current(compatibleWith traits: UITraitCollection = .current) -> Theme {
            let body = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits)
            return Theme(
                bodyFont: body,
                textColor: .label,
                markerColor: .tertiaryLabel,
                secondaryColor: .secondaryLabel,
                linkColor: .link,
                codeBackground: .tertiarySystemFill,
                codeBlockBackground: .secondarySystemFill,
                quoteColor: .secondaryLabel,
                headingFonts: [
                    UIFont.preferredFont(forTextStyle: .largeTitle, compatibleWith: traits).withWeight(.bold),
                    UIFont.preferredFont(forTextStyle: .title1, compatibleWith: traits).withWeight(.bold),
                    UIFont.preferredFont(forTextStyle: .title2, compatibleWith: traits).withWeight(.bold),
                    UIFont.preferredFont(forTextStyle: .title3, compatibleWith: traits).withWeight(.semibold),
                    UIFont.preferredFont(forTextStyle: .headline, compatibleWith: traits),
                    UIFont.preferredFont(forTextStyle: .subheadline, compatibleWith: traits).withWeight(.semibold),
                ]
            )
        }
    }

    static func attributedString(from markdown: String, theme: Theme = .current()) -> NSAttributedString {
        let parsed = parse(markdown)
        let output = NSMutableAttributedString(string: markdown)
        let full = NSRange(location: 0, length: output.length)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 3
        paragraph.paragraphSpacing = 6
        output.addAttributes([
            .font: theme.bodyFont,
            .foregroundColor: theme.textColor,
            .paragraphStyle: paragraph,
        ], range: full)

        let markerKinds: Set<MarkdownTokenKind> = [
            .headingMarker, .blockquoteMarker, .inlineCodeMarker, .linkMarker, .syntax, .codeFence, .listMarker,
        ]
        for token in parsed.tokens where !markerKinds.contains(token.kind) {
            apply(token, to: output, theme: theme, markdown: markdown as NSString)
        }
        for token in parsed.tokens where markerKinds.contains(token.kind) {
            apply(token, to: output, theme: theme, markdown: markdown as NSString)
        }
        for link in parsed.links {
            let visible = visibleLinkRange(link, in: markdown as NSString)
            if visible.length > 0, visible.location + visible.length <= output.length {
                output.addAttribute(.link, value: link.url, range: visible)
            }
        }
        return output
    }

    private static func visibleLinkRange(_ link: MarkdownLinkHit, in ns: NSString) -> NSRange {
        let snippet = ns.substring(with: link.range)
        if snippet.hasPrefix("[" ) || snippet.hasPrefix("![") {
            let nsSnippet = snippet as NSString
            let open = nsSnippet.range(of: "[")
            let close = nsSnippet.range(of: "]")
            if open.location != NSNotFound, close.location != NSNotFound, close.location > open.location {
                return NSRange(location: link.range.location + open.location + 1, length: close.location - open.location - 1)
            }
        }
        return link.range
    }

    static func tokens(in markdown: String) -> [MarkdownToken] {
        parse(markdown).tokens
    }

    static func checkboxes(in markdown: String) -> [MarkdownCheckbox] {
        parse(markdown).checkboxes
    }

    static func links(in markdown: String) -> [MarkdownLinkHit] {
        parse(markdown).links
    }

    static func checkbox(at utf16Offset: Int, in markdown: String) -> MarkdownCheckbox? {
        checkboxes(in: markdown).first { NSLocationInRange(utf16Offset, $0.range) || utf16Offset == $0.range.location + $0.range.length }
    }

    static func toggledCheckboxMarkdown(in markdown: String, at utf16Offset: Int) -> String? {
        guard let box = checkbox(at: utf16Offset, in: markdown) else { return nil }
        let ns = markdown as NSString
        guard box.range.location + box.range.length <= ns.length else { return nil }
        let replacement = box.checked ? "[ ]" : "[x]"
        return ns.replacingCharacters(in: box.range, with: replacement)
    }

    private struct ParseResult {
        var tokens: [MarkdownToken]
        var checkboxes: [MarkdownCheckbox]
        var links: [MarkdownLinkHit]
    }

    private static func parse(_ markdown: String) -> ParseResult {
        let ns = markdown as NSString
        var tokens: [MarkdownToken] = []
        var checkboxes: [MarkdownCheckbox] = []
        var links: [MarkdownLinkHit] = []
        var location = 0
        var fence: (marker: unichar, length: Int)?

        while location <= ns.length {
            if location == ns.length {
                break
            }
            let remaining = NSRange(location: location, length: ns.length - location)
            let newline = ns.range(of: "\n", options: [], range: remaining)
            let lineEnd = newline.location == NSNotFound ? ns.length : newline.location
            let lineRange = NSRange(location: location, length: lineEnd - location)
            let line = ns.substring(with: lineRange)

            if let open = fence {
                tokens.append(MarkdownToken(kind: .codeBlock, range: lineRange))
                if isClosingFence(line, marker: open.marker, length: open.length) {
                    tokens.append(MarkdownToken(kind: .codeFence, range: lineRange))
                    fence = nil
                }
            } else if let open = openingFence(line) {
                fence = open
                tokens.append(MarkdownToken(kind: .codeFence, range: lineRange))
                tokens.append(MarkdownToken(kind: .codeBlock, range: lineRange))
            } else if isHorizontalRule(line) {
                tokens.append(MarkdownToken(kind: .horizontalRule, range: lineRange))
            } else {
                parseBlockLine(
                    line: line,
                    lineRange: lineRange,
                    ns: ns,
                    tokens: &tokens,
                    checkboxes: &checkboxes,
                    links: &links
                )
            }

            if newline.location == NSNotFound { break }
            location = newline.location + 1
        }

        return ParseResult(tokens: tokens, checkboxes: checkboxes, links: links)
    }

    private static func parseBlockLine(
        line: String,
        lineRange: NSRange,
        ns: NSString,
        tokens: inout [MarkdownToken],
        checkboxes: inout [MarkdownCheckbox],
        links: inout [MarkdownLinkHit]
    ) {
        let scalars = Array(line.utf16)
        var index = 0
        var consumed = 0

        let leadingSpaces = countLeadingSpaces(scalars, from: 0, max: 3)
        index = leadingSpaces

        if index < scalars.count, scalars[index] == 0x23 { // #
            var hashes = 0
            while index + hashes < scalars.count, scalars[index + hashes] == 0x23, hashes < 6 {
                hashes += 1
            }
            let after = index + hashes
            if hashes > 0, after == scalars.count || isSpace(scalars[after]) {
                let markerStart = lineRange.location + leadingSpaces
                tokens.append(MarkdownToken(kind: .headingMarker, range: NSRange(location: markerStart, length: hashes)))
                tokens.append(MarkdownToken(kind: .heading, range: lineRange))
                consumed = after
                if consumed < scalars.count, isSpace(scalars[consumed]) { consumed += 1 }
                parseInline(
                    ns: ns,
                    range: NSRange(location: lineRange.location + consumed, length: max(0, lineRange.length - consumed)),
                    tokens: &tokens,
                    links: &links
                )
                return
            }
        }

        if index < scalars.count, scalars[index] == 0x3E { // >
            let markerStart = lineRange.location + index
            var markerLength = 1
            if index + 1 < scalars.count, isSpace(scalars[index + 1]) { markerLength = 2 }
            tokens.append(MarkdownToken(kind: .blockquoteMarker, range: NSRange(location: markerStart, length: markerLength)))
            tokens.append(MarkdownToken(kind: .blockquote, range: lineRange))
            consumed = index + markerLength
            parseInline(
                ns: ns,
                range: NSRange(location: lineRange.location + consumed, length: max(0, lineRange.length - consumed)),
                tokens: &tokens,
                links: &links
            )
            return
        }

        if let list = listPrefix(scalars, from: 0) {
            tokens.append(MarkdownToken(kind: .listMarker, range: NSRange(location: lineRange.location + list.marker.location, length: list.marker.length)))
            if let box = list.checkbox {
                let boxRange = NSRange(location: lineRange.location + box.location, length: box.length)
                tokens.append(MarkdownToken(kind: .checkbox, range: boxRange))
                checkboxes.append(MarkdownCheckbox(range: boxRange, checked: list.checked))
            }
            consumed = list.contentStart
            parseInline(
                ns: ns,
                range: NSRange(location: lineRange.location + consumed, length: max(0, lineRange.length - consumed)),
                tokens: &tokens,
                links: &links
            )
            return
        }

        parseInline(ns: ns, range: lineRange, tokens: &tokens, links: &links)
    }

    private static func parseInline(
        ns: NSString,
        range: NSRange,
        tokens: inout [MarkdownToken],
        links: inout [MarkdownLinkHit]
    ) {
        guard range.length > 0 else { return }
        var protected = IndexSet()
        scanInlineCode(ns: ns, range: range, tokens: &tokens, protected: &protected)
        scanLinks(ns: ns, range: range, tokens: &tokens, links: &links, protected: &protected)
        scanAutolinks(ns: ns, range: range, tokens: &tokens, links: &links, protected: &protected)
        scanDelimited(ns: ns, range: range, delimiter: "~~", kind: .strikethrough, tokens: &tokens, protected: &protected)
        scanDelimited(ns: ns, range: range, delimiter: "**", kind: .bold, tokens: &tokens, protected: &protected)
        scanDelimited(ns: ns, range: range, delimiter: "__", kind: .bold, tokens: &tokens, protected: &protected)
        scanDelimited(ns: ns, range: range, delimiter: "*", kind: .italic, tokens: &tokens, protected: &protected, underscore: false)
        scanDelimited(ns: ns, range: range, delimiter: "_", kind: .italic, tokens: &tokens, protected: &protected, underscore: true)
    }

    private static func scanInlineCode(
        ns: NSString,
        range: NSRange,
        tokens: inout [MarkdownToken],
        protected: inout IndexSet
    ) {
        var cursor = range.location
        let end = range.location + range.length
        while cursor < end {
            if protected.contains(cursor) {
                cursor += 1
                continue
            }
            if ns.character(at: cursor) != 0x60 { // `
                cursor += 1
                continue
            }
            var ticks = 0
            while cursor + ticks < end, ns.character(at: cursor + ticks) == 0x60 { ticks += 1 }
            let searchStart = cursor + ticks
            var found: Int?
            var look = searchStart
            while look < end {
                if ns.character(at: look) == 0x60 {
                    var close = 0
                    while look + close < end, ns.character(at: look + close) == 0x60 { close += 1 }
                    if close == ticks {
                        found = look
                        break
                    }
                    look += close
                } else {
                    look += 1
                }
            }
            if let close = found {
                let markerOpen = NSRange(location: cursor, length: ticks)
                let content = NSRange(location: searchStart, length: close - searchStart)
                let markerClose = NSRange(location: close, length: ticks)
                tokens.append(MarkdownToken(kind: .inlineCodeMarker, range: markerOpen))
                tokens.append(MarkdownToken(kind: .inlineCode, range: content))
                tokens.append(MarkdownToken(kind: .inlineCodeMarker, range: markerClose))
                protected.insert(integersIn: cursor..<(close + ticks))
                cursor = close + ticks
            } else {
                cursor += ticks
            }
        }
    }

    private static func scanLinks(
        ns: NSString,
        range: NSRange,
        tokens: inout [MarkdownToken],
        links: inout [MarkdownLinkHit],
        protected: inout IndexSet
    ) {
        var cursor = range.location
        let end = range.location + range.length
        while cursor < end {
            if protected.contains(cursor) {
                cursor += 1
                continue
            }
            let isImage = ns.character(at: cursor) == 0x21 && cursor + 1 < end && ns.character(at: cursor + 1) == 0x5B
            let isLink = ns.character(at: cursor) == 0x5B
            if !isImage && !isLink {
                cursor += 1
                continue
            }
            let openBracket = isImage ? cursor + 1 : cursor
            guard let closeBracket = indexOf(ns, character: 0x5D, from: openBracket + 1, end: end, protected: protected),
                  closeBracket + 1 < end,
                  ns.character(at: closeBracket + 1) == 0x28,
                  let closeParen = indexOf(ns, character: 0x29, from: closeBracket + 2, end: end, protected: protected)
            else {
                cursor += 1
                continue
            }
            let full = NSRange(location: cursor, length: closeParen - cursor + 1)
            let textRange = NSRange(location: openBracket + 1, length: closeBracket - openBracket - 1)
            let urlRange = NSRange(location: closeBracket + 2, length: closeParen - closeBracket - 2)
            tokens.append(MarkdownToken(kind: .linkMarker, range: NSRange(location: cursor, length: openBracket - cursor + 1)))
            tokens.append(MarkdownToken(kind: .link, range: textRange))
            tokens.append(MarkdownToken(kind: .linkMarker, range: NSRange(location: closeBracket, length: closeParen - closeBracket + 1)))
            if urlRange.length > 0 {
                let raw = ns.substring(with: urlRange).trimmingCharacters(in: .whitespaces)
                if let url = URL(string: raw) ?? URL(string: raw.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed) ?? raw) {
                    links.append(MarkdownLinkHit(range: full, url: url))
                }
            }
            protected.insert(integersIn: full.location..<(full.location + full.length))
            cursor = full.location + full.length
        }
    }

    private static func scanAutolinks(
        ns: NSString,
        range: NSRange,
        tokens: inout [MarkdownToken],
        links: inout [MarkdownLinkHit],
        protected: inout IndexSet
    ) {
        let text = ns.substring(with: range)
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return }
        detector.enumerateMatches(in: text, options: [], range: NSRange(location: 0, length: (text as NSString).length)) { match, _, _ in
            guard let match, let url = match.url else { return }
            let absolute = NSRange(location: range.location + match.range.location, length: match.range.length)
            if protected.contains(absolute.location) { return }
            tokens.append(MarkdownToken(kind: .link, range: absolute))
            links.append(MarkdownLinkHit(range: absolute, url: url))
            protected.insert(integersIn: absolute.location..<(absolute.location + absolute.length))
        }
    }

    private static func scanDelimited(
        ns: NSString,
        range: NSRange,
        delimiter: String,
        kind: MarkdownTokenKind,
        tokens: inout [MarkdownToken],
        protected: inout IndexSet,
        underscore: Bool = false
    ) {
        let delim = delimiter as NSString
        let dlen = delim.length
        var cursor = range.location
        let end = range.location + range.length
        while cursor + dlen <= end {
            if protected.contains(cursor) || !matches(ns, at: cursor, delimiter: delim) {
                cursor += 1
                continue
            }
            if underscore, cursor > range.location, isWord(ns.character(at: cursor - 1)) {
                cursor += 1
                continue
            }
            if delimiter == "*", cursor + 1 < end, ns.character(at: cursor + 1) == 0x2A {
                cursor += 1
                continue
            }
            var look = cursor + dlen
            var close: Int?
            while look + dlen <= end {
                if !protected.contains(look), matches(ns, at: look, delimiter: delim) {
                    if delimiter == "*", look + 1 < end, ns.character(at: look + 1) == 0x2A {
                        look += 1
                        continue
                    }
                    if underscore, look + dlen < end, isWord(ns.character(at: look + dlen)) {
                        look += 1
                        continue
                    }
                    if look > cursor + dlen {
                        close = look
                        break
                    }
                }
                look += 1
            }
            if let close {
                tokens.append(MarkdownToken(kind: .syntax, range: NSRange(location: cursor, length: dlen)))
                tokens.append(MarkdownToken(kind: kind, range: NSRange(location: cursor + dlen, length: close - cursor - dlen)))
                tokens.append(MarkdownToken(kind: .syntax, range: NSRange(location: close, length: dlen)))
                protected.insert(integersIn: cursor..<(close + dlen))
                cursor = close + dlen
            } else {
                cursor += 1
            }
        }
    }

    private static func apply(_ token: MarkdownToken, to output: NSMutableAttributedString, theme: Theme, markdown: NSString) {
        guard token.range.location != NSNotFound,
              token.range.location >= 0,
              token.range.location + token.range.length <= output.length
        else { return }

        switch token.kind {
        case .heading:
            let line = markdown.substring(with: token.range)
            let level = headingLevel(line)
            let font = theme.headingFonts[max(0, min(5, level - 1))]
            output.addAttributes([.font: font, .foregroundColor: theme.textColor], range: token.range)
        case .headingMarker, .blockquoteMarker, .inlineCodeMarker, .linkMarker, .syntax, .codeFence:
            output.addAttributes([
                .foregroundColor: theme.markerColor,
                .font: markerFont(from: output, range: token.range, fallback: theme.bodyFont),
            ], range: token.range)
        case .bold:
            output.enumerateAttribute(.font, in: token.range) { value, range, _ in
                let font = (value as? UIFont) ?? theme.bodyFont
                output.addAttribute(.font, value: font.withTraits(.traitBold), range: range)
            }
        case .italic:
            output.enumerateAttribute(.font, in: token.range) { value, range, _ in
                let font = (value as? UIFont) ?? theme.bodyFont
                output.addAttribute(.font, value: font.withTraits(.traitItalic), range: range)
            }
        case .strikethrough:
            output.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: token.range)
        case .inlineCode:
            output.addAttributes([
                .font: UIFont.monospacedSystemFont(ofSize: theme.bodyFont.pointSize - 1, weight: .regular),
                .backgroundColor: theme.codeBackground,
            ], range: token.range)
        case .codeBlock:
            let style = NSMutableParagraphStyle()
            style.lineSpacing = 2
            style.paragraphSpacing = 2
            style.firstLineHeadIndent = 8
            style.headIndent = 8
            output.addAttributes([
                .font: UIFont.monospacedSystemFont(ofSize: theme.bodyFont.pointSize - 1, weight: .regular),
                .backgroundColor: theme.codeBlockBackground,
                .paragraphStyle: style,
            ], range: token.range)
        case .blockquote:
            let style = NSMutableParagraphStyle()
            style.lineSpacing = 3
            style.firstLineHeadIndent = 14
            style.headIndent = 14
            output.addAttributes([
                .foregroundColor: theme.quoteColor,
                .paragraphStyle: style,
            ], range: token.range)
        case .listMarker:
            output.addAttribute(.foregroundColor, value: theme.secondaryColor, range: token.range)
        case .checkbox:
            output.addAttributes([
                .foregroundColor: theme.linkColor,
                .font: theme.bodyFont.withWeight(.semibold),
            ], range: token.range)
        case .link:
            output.addAttributes([
                .foregroundColor: theme.linkColor,
                .underlineStyle: NSUnderlineStyle.single.rawValue,
            ], range: token.range)
            let snippet = markdown.substring(with: token.range)
            if let url = URL(string: snippet), url.scheme != nil {
                output.addAttribute(.link, value: url, range: token.range)
            }
        case .horizontalRule:
            output.addAttributes([
                .foregroundColor: theme.markerColor,
                .strikethroughStyle: NSUnderlineStyle.single.rawValue,
            ], range: token.range)
        }
    }

    private static func markerFont(from output: NSAttributedString, range: NSRange, fallback: UIFont) -> UIFont {
        let current = (output.attribute(.font, at: range.location, effectiveRange: nil) as? UIFont) ?? fallback
        return current.withSize(max(11, current.pointSize - 1))
    }

    private static func headingLevel(_ line: String) -> Int {
        var hashes = 0
        for scalar in line.utf16 {
            if scalar == 0x20 { continue }
            if scalar == 0x23 { hashes += 1 } else { break }
            if hashes == 6 { break }
        }
        return max(1, hashes)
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

    private struct ListPrefix {
        var marker: NSRange
        var checkbox: NSRange?
        var checked: Bool
        var contentStart: Int
    }

    private static func listPrefix(_ scalars: [unichar], from start: Int) -> ListPrefix? {
        var index = start
        while index < scalars.count, isSpace(scalars[index]) { index += 1 }
        guard index < scalars.count else { return nil }
        let markerStart = index
        if scalars[index] == 0x2D || scalars[index] == 0x2A || scalars[index] == 0x2B {
            index += 1
        } else if isDigit(scalars[index]) {
            while index < scalars.count, isDigit(scalars[index]) { index += 1 }
            guard index < scalars.count, scalars[index] == 0x2E || scalars[index] == 0x29 else { return nil }
            index += 1
        } else {
            return nil
        }
        guard index < scalars.count, isSpace(scalars[index]) else { return nil }
        let marker = NSRange(location: markerStart, length: index - markerStart)
        while index < scalars.count, isSpace(scalars[index]) { index += 1 }

        var checkbox: NSRange?
        var checked = false
        if index + 2 < scalars.count, scalars[index] == 0x5B, scalars[index + 2] == 0x5D {
            let mid = scalars[index + 1]
            if mid == 0x20 || mid == 0x78 || mid == 0x58 {
                checkbox = NSRange(location: index, length: 3)
                checked = mid != 0x20
                index += 3
                if index < scalars.count, isSpace(scalars[index]) { index += 1 }
            }
        }
        return ListPrefix(marker: marker, checkbox: checkbox, checked: checked, contentStart: index)
    }

    private static func countLeadingSpaces(_ scalars: [unichar], from start: Int, max: Int) -> Int {
        var count = 0
        while start + count < scalars.count, isSpace(scalars[start + count]), count < max {
            count += 1
        }
        return count
    }

    private static func indexOf(_ ns: NSString, character: unichar, from: Int, end: Int, protected: IndexSet) -> Int? {
        var cursor = from
        while cursor < end {
            if !protected.contains(cursor), ns.character(at: cursor) == character {
                return cursor
            }
            cursor += 1
        }
        return nil
    }

    private static func matches(_ ns: NSString, at location: Int, delimiter: NSString) -> Bool {
        guard location + delimiter.length <= ns.length else { return false }
        for offset in 0..<delimiter.length where ns.character(at: location + offset) != delimiter.character(at: offset) {
            return false
        }
        return true
    }

    private static func isSpace(_ value: unichar) -> Bool {
        value == 0x20 || value == 0x09
    }

    private static func isDigit(_ value: unichar) -> Bool {
        value >= 0x30 && value <= 0x39
    }

    private static func isWord(_ value: unichar) -> Bool {
        (value >= 0x30 && value <= 0x39)
            || (value >= 0x41 && value <= 0x5A)
            || (value >= 0x61 && value <= 0x7A)
            || value == 0x5F
    }
}

private extension UIFont {
    func withWeight(_ weight: UIFont.Weight) -> UIFont {
        let descriptor = fontDescriptor.addingAttributes([
            .traits: [UIFontDescriptor.TraitKey.weight: weight],
        ])
        return UIFont(descriptor: descriptor, size: pointSize)
    }

    func withTraits(_ traits: UIFontDescriptor.SymbolicTraits) -> UIFont {
        var combined = fontDescriptor.symbolicTraits
        combined.insert(traits)
        guard let descriptor = fontDescriptor.withSymbolicTraits(combined) else { return self }
        return UIFont(descriptor: descriptor, size: pointSize)
    }
}
