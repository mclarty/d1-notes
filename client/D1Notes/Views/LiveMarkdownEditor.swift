import SwiftUI
import UIKit

struct LiveMarkdownEditor: UIViewRepresentable {
    @Binding var markdown: String
    var onChange: () -> Void
    var onOpenURL: ((URL) -> Void)?

    func makeCoordinator() -> Coordinator {
        Coordinator(markdown: $markdown, onChange: onChange, onOpenURL: onOpenURL)
    }

    func makeUIView(context: Context) -> LiveMarkdownTextView {
        let view = LiveMarkdownTextView()
        view.delegate = context.coordinator
        view.coordinator = context.coordinator
        context.coordinator.textView = view
        view.applyMarkdown(markdown, preservingSelection: false)
        return view
    }

    func updateUIView(_ view: LiveMarkdownTextView, context: Context) {
        context.coordinator.markdown = $markdown
        context.coordinator.onChange = onChange
        context.coordinator.onOpenURL = onOpenURL
        view.coordinator = context.coordinator
        if view.plainMarkdown != markdown {
            view.applyMarkdown(markdown, preservingSelection: view.isFirstResponder)
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var markdown: Binding<String>
        var onChange: () -> Void
        var onOpenURL: ((URL) -> Void)?
        weak var textView: LiveMarkdownTextView?
        var isEditing = false

        init(markdown: Binding<String>, onChange: @escaping () -> Void, onOpenURL: ((URL) -> Void)?) {
            self.markdown = markdown
            self.onChange = onChange
            self.onOpenURL = onOpenURL
        }

        func textViewDidBeginEditing(_ textView: UITextView) {
            isEditing = true
            (textView as? LiveMarkdownTextView)?.refreshTablePresentation()
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            isEditing = false
            (textView as? LiveMarkdownTextView)?.refreshTablePresentation()
        }

        func textViewDidChange(_ textView: UITextView) {
            guard let live = textView as? LiveMarkdownTextView, !live.isApplyingStyle else { return }
            let next = live.plainMarkdown
            if markdown.wrappedValue != next {
                markdown.wrappedValue = next
                onChange()
            }
            if live.markedTextRange == nil {
                live.restylePreservingSelection()
            }
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            guard let live = textView as? LiveMarkdownTextView, live.markedTextRange == nil else { return }
            live.resetTypingAttributes()
            live.refreshTablePresentation()
        }

        func textView(_ textView: UITextView, shouldInteractWith URL: URL, in characterRange: NSRange, interaction: UITextItemInteraction) -> Bool {
            onOpenURL?(URL)
            return false
        }
    }
}

final class LiveMarkdownTextView: UITextView, UIGestureRecognizerDelegate {
    weak var coordinator: LiveMarkdownEditor.Coordinator?
    private(set) var isApplyingStyle = false
    private var lastLayoutWidth: CGFloat = 0
    private var tableViews: [MarkdownTableView] = []
    private var renderedTables: [MarkdownTable] = []
    private var editingTableLocation: Int?
    private var isRefreshingTables = false

    var plainMarkdown: String { text ?? "" }

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        configure()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        configure()
    }

    private func configure() {
        backgroundColor = .clear
        isScrollEnabled = false
        adjustsFontForContentSizeCategory = true
        keyboardDismissMode = .interactive
        textContainerInset = UIEdgeInsets(top: 8, left: 2, bottom: 12, right: 2)
        textContainer.lineFragmentPadding = 0
        autocapitalizationType = .sentences
        autocorrectionType = .yes
        spellCheckingType = .yes
        smartQuotesType = .no
        smartDashesType = .no
        smartInsertDeleteType = .yes
        dataDetectorTypes = []
        accessibilityIdentifier = "live-markdown-editor"
        accessibilityLabel = "Note body"
        inputAccessoryView = makeToolbar()
        linkTextAttributes = [
            .foregroundColor: UIColor.link,
            .underlineStyle: NSUnderlineStyle.single.rawValue,
        ]
        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
        tap.delegate = self
        tap.cancelsTouchesInView = false
        addGestureRecognizer(tap)
        resetTypingAttributes()
        setContentHuggingPriority(.defaultLow, for: .horizontal)
        setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    }

    override var intrinsicContentSize: CGSize {
        let width = bounds.width > 0 ? bounds.width : UIScreen.main.bounds.width - 48
        let fitted = sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: UIView.noIntrinsicMetric, height: max(280, ceil(fitted.height)))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if abs(bounds.width - lastLayoutWidth) > 0.5 {
            lastLayoutWidth = bounds.width
            applyRenderedTableSpacing()
            invalidateIntrinsicContentSize()
        }
        layoutTableOverlays()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory
            || previousTraitCollection?.userInterfaceStyle != traitCollection.userInterfaceStyle {
            restylePreservingSelection()
        }
    }

    func applyMarkdown(_ markdown: String, preservingSelection: Bool) {
        let selected = selectedRange
        isApplyingStyle = true
        if plainMarkdown == markdown, textStorage.length == (markdown as NSString).length {
            applyAttributes(for: markdown)
        } else {
            attributedText = MarkdownHighlighter.attributedString(
                from: markdown,
                theme: .current(compatibleWith: traitCollection)
            )
        }
        isApplyingStyle = false
        if preservingSelection {
            selectedRange = clamped(selected)
        } else {
            selectedRange = NSRange(location: 0, length: 0)
        }
        resetTypingAttributes()
        refreshTablePresentation()
        invalidateIntrinsicContentSize()
    }

    func restylePreservingSelection() {
        guard !isApplyingStyle else { return }
        applyMarkdown(plainMarkdown, preservingSelection: true)
    }

    func refreshTablePresentation() {
        guard !isRefreshingTables, markedTextRange == nil else { return }
        isRefreshingTables = true
        defer { isRefreshingTables = false }

        let tables = MarkdownTableParser.tables(in: plainMarkdown)
        let selection = selectedRange
        if isFirstResponder, let match = tables.first(where: { table in
            NSIntersectionRange(selection, table.range).length > 0
                || (selection.length == 0 && table.contains(utf16Offset: selection.location))
        }) {
            editingTableLocation = match.range.location
        } else if !isFirstResponder {
            editingTableLocation = nil
        } else if let location = editingTableLocation,
                  tables.contains(where: { $0.range.location == location && $0.contains(utf16Offset: selection.location) }) {
            // Keep editing the same table while the caret stays inside it.
        } else {
            editingTableLocation = nil
        }

        let nextRendered = tables.filter { $0.range.location != editingTableLocation }
        if nextRendered.map(\.range) != renderedTables.map(\.range) {
            applyAttributes(for: plainMarkdown)
        }
        renderedTables = nextRendered
        applyRenderedTableAppearance()
        syncTableViews()
        layoutTableOverlays()
        invalidateIntrinsicContentSize()
    }

    private func applyAttributes(for markdown: String) {
        let highlighted = MarkdownHighlighter.attributedString(
            from: markdown,
            theme: .current(compatibleWith: traitCollection)
        )
        let full = NSRange(location: 0, length: textStorage.length)
        textStorage.beginEditing()
        textStorage.setAttributes([:], range: full)
        highlighted.enumerateAttributes(in: NSRange(location: 0, length: highlighted.length), options: []) { attributes, range, _ in
            textStorage.setAttributes(attributes, range: range)
        }
        textStorage.endEditing()
    }

    private func applyRenderedTableAppearance() {
        applyRenderedTableSpacing()
        textStorage.beginEditing()
        for table in renderedTables {
            let range = clamped(table.range)
            guard range.length > 0 else { continue }
            textStorage.addAttributes([
                .foregroundColor: UIColor.clear,
                .backgroundColor: UIColor.clear,
                .underlineStyle: 0,
            ], range: range)
        }
        if let location = editingTableLocation,
           let table = MarkdownTableParser.tables(in: plainMarkdown).first(where: { $0.range.location == location }) {
            let range = clamped(table.range)
            if range.length > 0 {
                textStorage.addAttribute(.backgroundColor, value: UIColor.tertiarySystemFill, range: range)
            }
        }
        textStorage.endEditing()
    }

    private func applyRenderedTableSpacing() {
        guard textStorage.length > 0 else { return }
        let markdown = plainMarkdown as NSString
        let width = max(bounds.width - textContainerInset.left - textContainerInset.right, 160)
        textStorage.beginEditing()
        for table in renderedTables {
            let range = clamped(table.range)
            guard range.length > 0 else { continue }
            let probe = MarkdownTableView()
            let size = probe.apply(table, availableWidth: width)
            let lineHeight = MarkdownTableLayout.reservedLineHeight(for: table, tableHeight: size.height, markdown: markdown)
            let style = NSMutableParagraphStyle()
            style.minimumLineHeight = lineHeight
            style.maximumLineHeight = lineHeight
            style.lineSpacing = 0
            style.paragraphSpacing = 0
            textStorage.addAttribute(.paragraphStyle, value: style, range: range)
        }
        textStorage.endEditing()
    }

    private func syncTableViews() {
        while tableViews.count > renderedTables.count {
            tableViews.removeLast().removeFromSuperview()
        }
        while tableViews.count < renderedTables.count {
            let view = MarkdownTableView()
            addSubview(view)
            tableViews.append(view)
        }
        for (index, table) in renderedTables.enumerated() {
            let view = tableViews[index]
            view.isHidden = false
            view.apply(table, availableWidth: max(bounds.width - 4, 160))
            view.onTap = { [weak self] in
                self?.beginEditingTable(table)
            }
        }
    }

    private func layoutTableOverlays() {
        layoutManager.ensureLayout(for: textContainer)
        for (index, table) in renderedTables.enumerated() where index < tableViews.count {
            let view = tableViews[index]
            let range = clamped(table.range)
            guard range.length > 0 else {
                view.isHidden = true
                continue
            }
            let glyphRange = layoutManager.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            var rect = layoutManager.boundingRect(forGlyphRange: glyphRange, in: textContainer)
            rect.origin.x += textContainerInset.left
            rect.origin.y += textContainerInset.top
            rect.size.width = max(bounds.width - textContainerInset.left - textContainerInset.right, rect.width)
            let height = view.intrinsicContentSize.height
            view.frame = CGRect(x: rect.origin.x, y: rect.origin.y, width: rect.size.width, height: max(height, rect.height))
            view.isHidden = false
        }
    }

    private func beginEditingTable(_ table: MarkdownTable) {
        editingTableLocation = table.range.location
        becomeFirstResponder()
        selectedRange = NSRange(location: min(table.range.location, (plainMarkdown as NSString).length), length: 0)
        refreshTablePresentation()
    }

    func resetTypingAttributes() {
        let theme = MarkdownHighlighter.Theme.current(compatibleWith: traitCollection)
        typingAttributes = [
            .font: theme.bodyFont,
            .foregroundColor: theme.textColor,
        ]
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }

    @objc private func handleTap(_ gesture: UITapGestureRecognizer) {
        guard gesture.state == .ended else { return }
        let point = gesture.location(in: self)
        if tableViews.contains(where: { !$0.isHidden && $0.frame.contains(point) }) {
            return
        }
        guard let position = closestPosition(to: point) else { return }
        let offset = self.offset(from: beginningOfDocument, to: position)
        if let toggled = MarkdownHighlighter.toggledCheckboxMarkdown(in: plainMarkdown, at: offset) {
            let selected = selectedRange
            applyMarkdown(toggled, preservingSelection: false)
            selectedRange = clamped(selected)
            coordinator?.markdown.wrappedValue = toggled
            coordinator?.onChange()
            return
        }
        if let link = MarkdownHighlighter.links(in: plainMarkdown).first(where: { NSLocationInRange(offset, $0.range) }) {
            coordinator?.onOpenURL?(link.url)
        }
    }

    private func clamped(_ range: NSRange) -> NSRange {
        let length = (text as NSString?)?.length ?? 0
        let location = min(max(0, range.location), length)
        let maxLength = max(0, length - location)
        return NSRange(location: location, length: min(range.length, maxLength))
    }

    private func makeToolbar() -> UIToolbar {
        let toolbar = UIToolbar()
        toolbar.sizeToFit()
        let items: [UIBarButtonItem] = [
            UIBarButtonItem(title: "H", style: .plain, target: self, action: #selector(insertHeading)),
            UIBarButtonItem(image: UIImage(systemName: "bold"), style: .plain, target: self, action: #selector(insertBold)),
            UIBarButtonItem(image: UIImage(systemName: "italic"), style: .plain, target: self, action: #selector(insertItalic)),
            UIBarButtonItem(image: UIImage(systemName: "checklist"), style: .plain, target: self, action: #selector(insertChecklist)),
            UIBarButtonItem(image: UIImage(systemName: "tablecells"), style: .plain, target: self, action: #selector(insertTable)),
            UIBarButtonItem(image: UIImage(systemName: "chevron.left.forwardslash.chevron.right"), style: .plain, target: self, action: #selector(insertCode)),
            UIBarButtonItem(image: UIImage(systemName: "link"), style: .plain, target: self, action: #selector(insertLink)),
            UIBarButtonItem(systemItem: .flexibleSpace),
            UIBarButtonItem(image: UIImage(systemName: "keyboard.chevron.compact.down"), style: .plain, target: self, action: #selector(dismissKeyboard)),
        ]
        items[0].accessibilityLabel = "Heading"
        items[1].accessibilityLabel = "Bold"
        items[2].accessibilityLabel = "Italic"
        items[3].accessibilityLabel = "Checklist"
        items[4].accessibilityLabel = "Table"
        items[5].accessibilityLabel = "Code"
        items[6].accessibilityLabel = "Link"
        items[8].accessibilityLabel = "Dismiss Keyboard"
        toolbar.items = items
        return toolbar
    }

    @objc private func insertHeading() { prefixCurrentLine("# ") }
    @objc private func insertBold() { wrapSelection(prefix: "**", suffix: "**", placeholder: "bold") }
    @objc private func insertItalic() { wrapSelection(prefix: "*", suffix: "*", placeholder: "italic") }
    @objc private func insertChecklist() { prefixCurrentLine("- [ ] ") }
    @objc private func insertCode() { wrapSelection(prefix: "`", suffix: "`", placeholder: "code") }
    @objc private func insertLink() { wrapSelection(prefix: "[", suffix: "](https://)", placeholder: "text") }
    @objc private func dismissKeyboard() { resignFirstResponder() }

    @objc private func insertTable() {
        let snippet = """
        | Column A | Column B |
        | --- | --- |
        |  |  |
        """
        let ns = plainMarkdown as NSString
        let range = clamped(selectedRange)
        let prefix = range.location > 0 && ns.substring(with: NSRange(location: range.location - 1, length: 1)) != "\n" ? "\n\n" : ""
        let suffix = range.location + range.length < ns.length ? "\n\n" : "\n"
        let replacement = prefix + snippet + suffix
        let next = ns.replacingCharacters(in: range, with: replacement)
        applyMarkdown(next, preservingSelection: false)
        let cursor = range.location + (replacement as NSString).length
        selectedRange = NSRange(location: min(cursor, (next as NSString).length), length: 0)
        publish(next)
        refreshTablePresentation()
    }

    private func wrapSelection(prefix: String, suffix: String, placeholder: String) {
        let ns = plainMarkdown as NSString
        let range = clamped(selectedRange)
        let selected = range.length > 0 ? ns.substring(with: range) : placeholder
        let replacement = prefix + selected + suffix
        let next = ns.replacingCharacters(in: range, with: replacement)
        applyMarkdown(next, preservingSelection: false)
        let cursor = range.location + (prefix as NSString).length + (selected as NSString).length
        selectedRange = NSRange(location: min(cursor, (next as NSString).length), length: 0)
        publish(next)
    }

    private func prefixCurrentLine(_ prefix: String) {
        let ns = plainMarkdown as NSString
        let range = clamped(selectedRange)
        let lineRange = ns.lineRange(for: NSRange(location: range.location, length: 0))
        let line = ns.substring(with: lineRange)
        let stripped = line.hasPrefix(prefix) ? String(line.dropFirst(prefix.count)) : prefix + line
        let next = ns.replacingCharacters(in: lineRange, with: stripped)
        applyMarkdown(next, preservingSelection: false)
        selectedRange = NSRange(location: min(lineRange.location + (stripped as NSString).length, (next as NSString).length), length: 0)
        publish(next)
    }

    private func publish(_ markdown: String) {
        coordinator?.markdown.wrappedValue = markdown
        coordinator?.onChange()
    }
}
