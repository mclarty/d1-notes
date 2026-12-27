import UIKit

final class MarkdownTablePaddedLabel: UILabel {
    var textInsets = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)

    override func drawText(in rect: CGRect) {
        super.drawText(in: rect.inset(by: textInsets))
    }

    override var intrinsicContentSize: CGSize {
        let size = super.intrinsicContentSize
        return CGSize(
            width: size.width + textInsets.left + textInsets.right,
            height: size.height + textInsets.top + textInsets.bottom
        )
    }

    override func textRect(forBounds bounds: CGRect, limitedToNumberOfLines numberOfLines: Int) -> CGRect {
        let inset = bounds.inset(by: textInsets)
        let rect = super.textRect(forBounds: inset, limitedToNumberOfLines: numberOfLines)
        return rect.inset(by: UIEdgeInsets(
            top: -textInsets.top,
            left: -textInsets.left,
            bottom: -textInsets.bottom,
            right: -textInsets.right
        ))
    }
}

final class MarkdownTableView: UIView {
    var onTap: (() -> Void)?

    private let scrollView = UIScrollView()
    private let grid = UIView()
    private var table: MarkdownTable?
    private var columnWidths: [CGFloat] = []
    private var rowHeights: [CGFloat] = []
    private var cellLabels: [[MarkdownTablePaddedLabel]] = []
    private var rowBackgrounds: [UIView] = []
    private var lastWidth: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        configure()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        configure()
    }

    private func configure() {
        backgroundColor = .clear
        isAccessibilityElement = false
        accessibilityIdentifier = "markdown-table"
        accessibilityLabel = "Markdown table"

        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.alwaysBounceHorizontal = true
        scrollView.alwaysBounceVertical = false
        scrollView.showsHorizontalScrollIndicator = true
        scrollView.showsVerticalScrollIndicator = false
        scrollView.isDirectionalLockEnabled = true
        scrollView.delaysContentTouches = false
        scrollView.backgroundColor = .clear
        addSubview(scrollView)

        grid.backgroundColor = .secondarySystemBackground
        grid.layer.cornerRadius = 10
        grid.layer.cornerCurve = .continuous
        grid.layer.borderWidth = 1 / max(UIScreen.main.scale, 1)
        grid.layer.borderColor = UIColor.separator.cgColor
        grid.clipsToBounds = true
        scrollView.addSubview(grid)

        NSLayoutConstraint.activate([
            scrollView.leadingAnchor.constraint(equalTo: leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: trailingAnchor),
            scrollView.topAnchor.constraint(equalTo: topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])

        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap))
        tap.cancelsTouchesInView = false
        addGestureRecognizer(tap)
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        grid.layer.borderColor = UIColor.separator.resolvedColor(with: traitCollection).cgColor
        if previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory
            || previousTraitCollection?.userInterfaceStyle != traitCollection.userInterfaceStyle {
            if let table {
                apply(table, availableWidth: bounds.width > 0 ? bounds.width : lastWidth)
            }
        }
    }

    @discardableResult
    func apply(_ table: MarkdownTable, availableWidth: CGFloat) -> CGSize {
        self.table = table
        lastWidth = availableWidth
        rebuild(table, availableWidth: max(availableWidth, 160))
        invalidateIntrinsicContentSize()
        setNeedsLayout()
        return CGSize(width: min(availableWidth, columnWidths.reduce(0, +)), height: rowHeights.reduce(0, +))
    }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: max(44, rowHeights.reduce(0, +)))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let contentWidth = max(bounds.width, columnWidths.reduce(0, +))
        let contentHeight = rowHeights.reduce(0, +)
        grid.frame = CGRect(x: 0, y: 0, width: contentWidth, height: contentHeight)
        scrollView.contentSize = CGSize(width: contentWidth, height: contentHeight)
        layoutCells()
    }

    @objc private func handleTap() {
        onTap?()
    }

    private func rebuild(_ table: MarkdownTable, availableWidth: CGFloat) {
        cellLabels.flatMap { $0 }.forEach { $0.removeFromSuperview() }
        rowBackgrounds.forEach { $0.removeFromSuperview() }
        cellLabels = []
        rowBackgrounds = []

        let theme = MarkdownHighlighter.Theme.current(compatibleWith: traitCollection)
        var rows: [[MarkdownTableCell]] = [table.normalizedCells(for: table.header)]
        rows.append(contentsOf: table.rows.map { table.normalizedCells(for: $0) })

        let paddingX: CGFloat = 10
        let paddingY: CGFloat = 8
        let minColumn: CGFloat = 72
        let maxColumn: CGFloat = 220

        var measured: [CGFloat] = Array(repeating: minColumn, count: table.columnCount)
        var attributedRows: [[NSAttributedString]] = []

        for (rowIndex, cells) in rows.enumerated() {
            var attributedCells: [NSAttributedString] = []
            for (column, cell) in cells.enumerated() {
                let attributed = Self.renderedCell(
                    cell.raw,
                    theme: theme,
                    header: rowIndex == 0,
                    alignment: alignment(table, column: column)
                )
                attributedCells.append(attributed)
                let size = attributed.boundingRect(
                    with: CGSize(width: maxColumn - paddingX * 2, height: .greatestFiniteMagnitude),
                    options: [.usesLineFragmentOrigin, .usesFontLeading],
                    context: nil
                )
                measured[column] = max(measured[column], min(maxColumn, ceil(size.width) + paddingX * 2))
            }
            attributedRows.append(attributedCells)
        }

        let total = measured.reduce(0, +)
        if total < availableWidth, total > 0 {
            let extra = availableWidth - total
            measured = measured.map { $0 + extra / CGFloat(measured.count) }
            let filled = measured.reduce(0, +)
            if filled < availableWidth, !measured.isEmpty {
                measured[measured.count - 1] += availableWidth - filled
            }
        }
        columnWidths = measured

        rowHeights = attributedRows.map { cells in
            var height: CGFloat = theme.bodyFont.lineHeight + paddingY * 2
            for (column, attributed) in cells.enumerated() {
                let size = attributed.boundingRect(
                    with: CGSize(width: max(24, columnWidths[column] - paddingX * 2), height: .greatestFiniteMagnitude),
                    options: [.usesLineFragmentOrigin, .usesFontLeading],
                    context: nil
                )
                height = max(height, ceil(size.height) + paddingY * 2)
            }
            return height
        }

        for (rowIndex, cells) in attributedRows.enumerated() {
            let rowBackground = UIView()
            rowBackground.backgroundColor = backgroundColor(rowIndex: rowIndex)
            grid.addSubview(rowBackground)
            rowBackgrounds.append(rowBackground)

            var labels: [MarkdownTablePaddedLabel] = []
            for attributed in cells {
                let label = MarkdownTablePaddedLabel()
                label.numberOfLines = 0
                label.attributedText = attributed
                label.adjustsFontForContentSizeCategory = true
                label.backgroundColor = .clear
                label.isAccessibilityElement = true
                label.accessibilityIdentifier = rowIndex == 0 ? "markdown-table-header" : "markdown-table-cell"
                grid.addSubview(label)
                labels.append(label)
            }
            cellLabels.append(labels)
        }
        accessibilityValue = rows.map { $0.map(\.raw).joined(separator: ", ") }.joined(separator: "; ")
    }

    private func layoutCells() {
        var y: CGFloat = 0
        let tableWidth = max(columnWidths.reduce(0, +), grid.bounds.width)
        for (rowIndex, labels) in cellLabels.enumerated() {
            var x: CGFloat = 0
            let height = rowHeights.indices.contains(rowIndex) ? rowHeights[rowIndex] : 44
            if rowBackgrounds.indices.contains(rowIndex) {
                rowBackgrounds[rowIndex].frame = CGRect(x: 0, y: y, width: tableWidth, height: height)
            }
            for (column, label) in labels.enumerated() {
                let width = columnWidths.indices.contains(column) ? columnWidths[column] : 72
                label.frame = CGRect(x: x, y: y, width: width, height: height)
                x += width
            }
            y += height
        }
    }

    private func backgroundColor(rowIndex: Int) -> UIColor {
        if rowIndex == 0 { return .tertiarySystemFill }
        if rowIndex % 2 == 0 { return UIColor.secondarySystemFill.withAlphaComponent(0.55) }
        return .secondarySystemBackground
    }

    private func alignment(_ table: MarkdownTable, column: Int) -> NSTextAlignment {
        guard column < table.alignments.count else { return .left }
        switch table.alignments[column] {
        case .center: return .center
        case .right: return .right
        case .left, .none: return .left
        }
    }

    static func renderedCell(
        _ raw: String,
        theme: MarkdownHighlighter.Theme,
        header: Bool,
        alignment: NSTextAlignment
    ) -> NSAttributedString {
        let highlighted = MarkdownHighlighter.attributedString(from: raw, theme: theme)
        let stripped = stripMarkers(highlighted, source: raw)
        let output = NSMutableAttributedString(attributedString: stripped)
        let full = NSRange(location: 0, length: output.length)
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = alignment
        paragraph.lineSpacing = 2
        output.addAttribute(.paragraphStyle, value: paragraph, range: full)
        if header, full.length > 0 {
            output.enumerateAttribute(.font, in: full) { value, range, _ in
                let font = (value as? UIFont) ?? theme.bodyFont
                output.addAttribute(.font, value: font.withTableWeight(.semibold), range: range)
            }
        }
        if output.length == 0 {
            output.append(NSAttributedString(string: " ", attributes: [
                .font: header ? theme.bodyFont.withTableWeight(.semibold) : theme.bodyFont,
                .foregroundColor: theme.textColor,
                .paragraphStyle: paragraph,
            ]))
        }
        return output
    }

    private static func stripMarkers(_ attributed: NSAttributedString, source: String) -> NSAttributedString {
        let tokens = MarkdownHighlighter.tokens(in: source)
        let markerKinds: Set<MarkdownTokenKind> = [
            .headingMarker, .blockquoteMarker, .inlineCodeMarker, .linkMarker, .syntax, .codeFence, .listMarker,
        ]
        let ranges = tokens
            .filter { markerKinds.contains($0.kind) }
            .map(\.range)
            .sorted { $0.location > $1.location }
        let output = NSMutableAttributedString(attributedString: attributed)
        for range in ranges {
            guard range.location >= 0, range.location + range.length <= output.length else { continue }
            output.deleteCharacters(in: range)
        }
        return output
    }
}

private extension UIFont {
    func withTableWeight(_ weight: UIFont.Weight) -> UIFont {
        let descriptor = fontDescriptor.addingAttributes([
            .traits: [UIFontDescriptor.TraitKey.weight: weight],
        ])
        return UIFont(descriptor: descriptor, size: pointSize)
    }
}

enum MarkdownTableLayout {
    static func reservedLineHeight(for table: MarkdownTable, tableHeight: CGFloat, markdown: NSString) -> CGFloat {
        let lineCount = max(1, numberOfLines(in: table.range, markdown: markdown))
        return max(22, ceil((tableHeight + 8) / CGFloat(lineCount)))
    }

    static func numberOfLines(in range: NSRange, markdown: NSString) -> Int {
        guard range.length > 0, range.location + range.length <= markdown.length else { return 1 }
        let snippet = markdown.substring(with: range)
        return max(1, snippet.split(separator: "\n", omittingEmptySubsequences: false).count)
    }
}
