import XCTest
import UIKit
@testable import D1Notes

final class MarkdownHighlighterTests: XCTestCase {
    func testHighlightingPreservesPlainMarkdownIncludingEmoji() {
        let markdown = "Hello 👋 **bold 🎉** and `code`"
        let attributed = MarkdownHighlighter.attributedString(from: markdown)
        XCTAssertEqual(attributed.string, markdown)
        XCTAssertEqual((attributed.string as NSString).length, (markdown as NSString).length)
    }

    func testHeadingsUseLargerBoldFontsAndDimMarkers() {
        let markdown = "# Title\n## Subtitle\n###### Tiny"
        let tokens = MarkdownHighlighter.tokens(in: markdown)
        XCTAssertTrue(tokens.contains { $0.kind == .heading && snippet(markdown, $0.range).contains("Title") })
        XCTAssertTrue(tokens.contains { $0.kind == .headingMarker && snippet(markdown, $0.range) == "#" })
        XCTAssertTrue(tokens.contains { $0.kind == .headingMarker && snippet(markdown, $0.range) == "##" })
        XCTAssertTrue(tokens.contains { $0.kind == .headingMarker && snippet(markdown, $0.range) == "######" })

        let attributed = MarkdownHighlighter.attributedString(from: markdown)
        let titleRange = (markdown as NSString).range(of: "Title")
        let bodyFont = UIFont.preferredFont(forTextStyle: .body)
        let titleFont = attributed.attribute(.font, at: titleRange.location, effectiveRange: nil) as? UIFont
        XCTAssertNotNil(titleFont)
        XCTAssertGreaterThan(titleFont?.pointSize ?? 0, bodyFont.pointSize)
        XCTAssertTrue(titleFont?.fontDescriptor.symbolicTraits.contains(.traitBold) ?? false)

        let markerRange = (markdown as NSString).range(of: "#")
        let markerColor = attributed.attribute(.foregroundColor, at: markerRange.location, effectiveRange: nil) as? UIColor
        XCTAssertEqual(markerColor, UIColor.tertiaryLabel)
    }

    func testBoldItalicAndStrikethrough() {
        let markdown = "Say **bold** and *italic* plus __also__ and _soft_ then ~~gone~~."
        let tokens = MarkdownHighlighter.tokens(in: markdown)
        XCTAssertTrue(tokens.contains { $0.kind == .bold && snippet(markdown, $0.range) == "bold" })
        XCTAssertTrue(tokens.contains { $0.kind == .italic && snippet(markdown, $0.range) == "italic" })
        XCTAssertTrue(tokens.contains { $0.kind == .bold && snippet(markdown, $0.range) == "also" })
        XCTAssertTrue(tokens.contains { $0.kind == .italic && snippet(markdown, $0.range) == "soft" })
        XCTAssertTrue(tokens.contains { $0.kind == .strikethrough && snippet(markdown, $0.range) == "gone" })

        let attributed = MarkdownHighlighter.attributedString(from: markdown)
        let boldFont = attributed.attribute(.font, at: (markdown as NSString).range(of: "bold").location, effectiveRange: nil) as? UIFont
        XCTAssertTrue(boldFont?.fontDescriptor.symbolicTraits.contains(.traitBold) ?? false)
        let italicFont = attributed.attribute(.font, at: (markdown as NSString).range(of: "italic").location, effectiveRange: nil) as? UIFont
        XCTAssertTrue(italicFont?.fontDescriptor.symbolicTraits.contains(.traitItalic) ?? false)
        let strike = attributed.attribute(.strikethroughStyle, at: (markdown as NSString).range(of: "gone").location, effectiveRange: nil) as? Int
        XCTAssertEqual(strike, NSUnderlineStyle.single.rawValue)
    }

    func testInlineAndFencedCode() {
        let markdown = "Use `let x = 1` then:\n```\nprint(x)\n```\n"
        let tokens = MarkdownHighlighter.tokens(in: markdown)
        XCTAssertTrue(tokens.contains { $0.kind == .inlineCode && snippet(markdown, $0.range) == "let x = 1" })
        XCTAssertTrue(tokens.contains { $0.kind == .codeFence })
        XCTAssertTrue(tokens.contains { $0.kind == .codeBlock && snippet(markdown, $0.range).contains("print(x)") })

        let attributed = MarkdownHighlighter.attributedString(from: markdown)
        let codeFont = attributed.attribute(.font, at: (markdown as NSString).range(of: "let x = 1").location, effectiveRange: nil) as? UIFont
        XCTAssertTrue(codeFont?.fontDescriptor.symbolicTraits.contains(.traitMonoSpace) ?? false)
        XCTAssertNotNil(attributed.attribute(.backgroundColor, at: (markdown as NSString).range(of: "let x = 1").location, effectiveRange: nil))
        let fenceFont = attributed.attribute(.font, at: (markdown as NSString).range(of: "print(x)").location, effectiveRange: nil) as? UIFont
        XCTAssertTrue(fenceFont?.fontDescriptor.symbolicTraits.contains(.traitMonoSpace) ?? false)
    }

    func testBlockquotesListsAndCheckboxes() {
        let markdown = "> quoted\n- bullet\n1. numbered\n- [ ] todo\n- [x] done"
        let tokens = MarkdownHighlighter.tokens(in: markdown)
        XCTAssertTrue(tokens.contains { $0.kind == .blockquote })
        XCTAssertTrue(tokens.contains { $0.kind == .blockquoteMarker && snippet(markdown, $0.range).hasPrefix(">") })
        XCTAssertTrue(tokens.contains { $0.kind == .listMarker && snippet(markdown, $0.range) == "-" })
        XCTAssertTrue(tokens.contains { $0.kind == .listMarker && snippet(markdown, $0.range) == "1." })
        XCTAssertTrue(tokens.contains { $0.kind == .checkbox && snippet(markdown, $0.range) == "[ ]" })
        XCTAssertTrue(tokens.contains { $0.kind == .checkbox && snippet(markdown, $0.range) == "[x]" })

        let boxes = MarkdownHighlighter.checkboxes(in: markdown)
        XCTAssertEqual(boxes.count, 2)
        XCTAssertEqual(boxes[0].checked, false)
        XCTAssertEqual(boxes[1].checked, true)

        let todoOffset = (markdown as NSString).range(of: "[ ]").location
        XCTAssertEqual(MarkdownHighlighter.toggledCheckboxMarkdown(in: markdown, at: todoOffset), "> quoted\n- bullet\n1. numbered\n- [x] todo\n- [x] done")
    }

    func testLinksAndHorizontalRules() {
        let markdown = "See [D1](https://example.com) and https://notes.example.com\n---\n***"
        let tokens = MarkdownHighlighter.tokens(in: markdown)
        XCTAssertTrue(tokens.contains { $0.kind == .link && snippet(markdown, $0.range) == "D1" })
        XCTAssertTrue(tokens.contains { $0.kind == .link && snippet(markdown, $0.range).contains("https://notes.example.com") })
        XCTAssertTrue(tokens.contains { $0.kind == .horizontalRule && snippet(markdown, $0.range) == "---" })
        XCTAssertTrue(tokens.contains { $0.kind == .horizontalRule && snippet(markdown, $0.range) == "***" })

        let links = MarkdownHighlighter.links(in: markdown)
        XCTAssertTrue(links.contains { $0.url.absoluteString == "https://example.com" })
        XCTAssertTrue(links.contains { $0.url.host == "notes.example.com" })

        let attributed = MarkdownHighlighter.attributedString(from: markdown)
        let link = attributed.attribute(.link, at: (markdown as NSString).range(of: "D1").location, effectiveRange: nil) as? URL
        XCTAssertEqual(link?.absoluteString, "https://example.com")
    }

    func testUTF16RangesStayAlignedAroundEmoji() {
        let markdown = "👋 `# heading` **🎉 party** [link 🚀](https://example.com/🚀)"
        let ns = markdown as NSString
        XCTAssertEqual(MarkdownHighlighter.attributedString(from: markdown).string, markdown)

        for token in MarkdownHighlighter.tokens(in: markdown) {
            XCTAssertGreaterThanOrEqual(token.range.location, 0)
            XCTAssertLessThanOrEqual(token.range.location + token.range.length, ns.length)
            _ = ns.substring(with: token.range)
        }

        let party = ns.range(of: "🎉 party")
        XCTAssertNotEqual(party.location, NSNotFound)
        let tokens = MarkdownHighlighter.tokens(in: markdown)
        XCTAssertTrue(tokens.contains { $0.kind == .bold && $0.range == party })

        let attributed = MarkdownHighlighter.attributedString(from: markdown)
        let font = attributed.attribute(.font, at: party.location, effectiveRange: nil) as? UIFont
        XCTAssertTrue(font?.fontDescriptor.symbolicTraits.contains(.traitBold) ?? false)
    }

    func testInlineCodeDoesNotStyleInnerMarkers() {
        let markdown = "Keep `**not bold**` literal"
        let tokens = MarkdownHighlighter.tokens(in: markdown)
        XCTAssertTrue(tokens.contains { $0.kind == .inlineCode && snippet(markdown, $0.range) == "**not bold**" })
        XCTAssertFalse(tokens.contains { $0.kind == .bold })
    }

    private func snippet(_ markdown: String, _ range: NSRange) -> String {
        (markdown as NSString).substring(with: range)
    }
}
