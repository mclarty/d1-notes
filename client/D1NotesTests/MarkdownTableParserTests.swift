import XCTest
import UIKit
@testable import D1Notes

final class MarkdownTableParserTests: XCTestCase {
    func testParsesStandardGFMTableWithAlignment() {
        let markdown = """
        | Item | Qty | Price |
        | :--- | :---: | ---: |
        | Latte | 2 | $4.50 |
        | Cookie | 1 | $2.00 |
        """
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 1)
        let table = tables[0]
        XCTAssertEqual(table.header.cells.map(\.raw), ["Item", "Qty", "Price"])
        XCTAssertEqual(table.alignments, [.left, .center, .right])
        XCTAssertEqual(table.rows.count, 2)
        XCTAssertEqual(table.rows[0].cells.map(\.raw), ["Latte", "2", "$4.50"])
        XCTAssertEqual(table.rows[1].cells.map(\.raw), ["Cookie", "1", "$2.00"])
        XCTAssertEqual((markdown as NSString).substring(with: table.range), markdown)
    }

    func testParsesTablesWithoutLeadingOrTrailingPipes() {
        let markdown = """
        Col A | Col B
        --- | ---
        one | two
        """
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 1)
        XCTAssertEqual(tables[0].header.cells.map(\.raw), ["Col A", "Col B"])
        XCTAssertEqual(tables[0].rows[0].cells.map(\.raw), ["one", "two"])
        XCTAssertEqual(tables[0].alignments, [.none, .none])
    }

    func testEscapedPipesStayInsideCells() {
        let markdown = """
        | Expr | Meaning |
        | --- | --- |
        | a \\| b | or |
        """
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 1)
        XCTAssertEqual(tables[0].rows[0].cells.map(\.raw), ["a | b", "or"])
    }

    func testIgnoresPipeLinesInsideFencedCodeBlocks() {
        let markdown = """
        ```
        | not | a table |
        | --- | --- |
        | x | y |
        ```

        | Real | Table |
        | --- | --- |
        | yes | ok |
        """
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 1)
        XCTAssertEqual(tables[0].header.cells.map(\.raw), ["Real", "Table"])
        XCTAssertEqual(tables[0].rows[0].cells.map(\.raw), ["yes", "ok"])
    }

    func testUnevenBodyRowsArePreservedAndNormalizedAtRenderTime() {
        let markdown = """
        | A | B | C |
        | --- | --- | --- |
        | only one |
        | too | many | cells | extra |
        """
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 1)
        let table = tables[0]
        XCTAssertEqual(table.rows[0].cells.map(\.raw), ["only one"])
        XCTAssertEqual(table.normalizedCells(for: table.rows[0]).map(\.raw), ["only one", "", ""])
        XCTAssertEqual(table.rows[1].cells.map(\.raw), ["too", "many", "cells", "extra"])
        XCTAssertEqual(table.normalizedCells(for: table.rows[1]).map(\.raw), ["too", "many", "cells"])
    }

    func testInlineMarkdownInsideCellsIsPreservedAsPlainSource() {
        let markdown = """
        | Style | Sample |
        | --- | --- |
        | bold | **Latte** |
        | italic | *Cookie* |
        | code | `sku` |
        | strike | ~~old~~ |
        | link | [D1](https://example.com) |
        """
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 1)
        XCTAssertEqual(tables[0].rows.map { $0.cells[1].raw }, [
            "**Latte**", "*Cookie*", "`sku`", "~~old~~", "[D1](https://example.com)",
        ])

        let theme = MarkdownHighlighter.Theme.current()
        let bold = MarkdownTableView.renderedCell("**Latte**", theme: theme, header: false, alignment: .left)
        XCTAssertEqual(bold.string, "Latte")
        let font = bold.attribute(.font, at: 0, effectiveRange: nil) as? UIFont
        XCTAssertTrue(font?.fontDescriptor.symbolicTraits.contains(.traitBold) ?? false)

        let italic = MarkdownTableView.renderedCell("*Cookie*", theme: theme, header: false, alignment: .left)
        XCTAssertEqual(italic.string, "Cookie")
        let italicFont = italic.attribute(.font, at: 0, effectiveRange: nil) as? UIFont
        XCTAssertTrue(italicFont?.fontDescriptor.symbolicTraits.contains(.traitItalic) ?? false)

        let code = MarkdownTableView.renderedCell("`sku`", theme: theme, header: false, alignment: .left)
        XCTAssertEqual(code.string, "sku")

        let strike = MarkdownTableView.renderedCell("~~old~~", theme: theme, header: false, alignment: .left)
        XCTAssertEqual(strike.string, "old")
        let strikeStyle = strike.attribute(.strikethroughStyle, at: 0, effectiveRange: nil) as? Int
        XCTAssertEqual(strikeStyle, NSUnderlineStyle.single.rawValue)

        let link = MarkdownTableView.renderedCell("[D1](https://example.com)", theme: theme, header: false, alignment: .left)
        XCTAssertEqual(link.string, "D1")
    }

    func testUTF16RangesStayAlignedAroundEmoji() {
        let markdown = """
        | Name | Note |
        | --- | --- |
        | 👋 Latte | party 🎉 |
        """
        let ns = markdown as NSString
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 1)
        let table = tables[0]
        XCTAssertGreaterThanOrEqual(table.range.location, 0)
        XCTAssertLessThanOrEqual(table.range.location + table.range.length, ns.length)
        XCTAssertEqual(ns.substring(with: table.range), markdown)

        for cell in table.header.cells + table.rows.flatMap(\.cells) {
            XCTAssertGreaterThanOrEqual(cell.range.location, 0)
            XCTAssertLessThanOrEqual(cell.range.location + cell.range.length, ns.length)
            XCTAssertEqual(MarkdownTableParser.unescapePipes(ns.substring(with: cell.range)), cell.raw)
        }
        XCTAssertEqual(table.rows[0].cells.map(\.raw), ["👋 Latte", "party 🎉"])
    }

    func testParserDoesNotRewritePlainMarkdown() {
        let markdown = """
        Intro paragraph.

        | A | B |
        | --- | --- |
        | 1 | 2 |

        Outro **still markdown**.
        """
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 1)
        XCTAssertEqual(MarkdownHighlighter.attributedString(from: markdown).string, markdown)
        XCTAssertTrue(markdown.contains("| A | B |"))
        XCTAssertEqual(tables[0].rows[0].cells.map(\.raw), ["1", "2"])
    }

    func testMultipleTablesAndSurroundingBlocks() {
        let markdown = """
        # Title

        | One | Two |
        | --- | --- |
        | a | b |

        - list item

        | Three | Four |
        | :---: | ---: |
        | c | d |
        """
        let tables = MarkdownTableParser.tables(in: markdown)
        XCTAssertEqual(tables.count, 2)
        XCTAssertEqual(tables[0].header.cells.map(\.raw), ["One", "Two"])
        XCTAssertEqual(tables[1].header.cells.map(\.raw), ["Three", "Four"])
        XCTAssertEqual(tables[1].alignments, [.center, .right])
    }

    func testSetextUnderlineIsNotATable() {
        let markdown = """
        Title
        ---
        Body
        """
        XCTAssertTrue(MarkdownTableParser.tables(in: markdown).isEmpty)
    }
}
