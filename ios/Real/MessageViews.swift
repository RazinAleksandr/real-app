import RealKit
import SwiftUI

/// What you wrote: a bubble on the right. A dim one until the transcript has it. What it carries (AJournal notes,
/// pictures, files at its start; a note's reference anywhere) shows as chips, as on the Mac (web Attachments.jsx), not
/// as the paths the chat was given.
struct UserBubble: View {
  let text: String
  var pending = false
  @Environment(AppModel.self) private var model

  var body: some View {
    let (chips, parts) = MessageAttachments.split(text)
    HStack {
      Spacer(minLength: 52)
      // grey, as in chat apps: colour in Real means a status (blue is working)
      VStack(alignment: .leading, spacing: 6) {
        ForEach(Array(chips.enumerated()), id: \.offset) { _, c in chip(c) }
        if !parts.isEmpty || chips.isEmpty { words(parts) }
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 10)
      .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 20, style: .continuous))
    }
    .opacity(pending ? 0.55 : 1)
  }

  private func chip(_ c: MessageAttachments.Chip) -> some View {
    let (icon, label, images): (String, String, Int) =
      switch c {
      case .note(let id, let excerpt, let n): (excerpt ? "text.quote" : "book.closed", title(id), n)
      case .image(let name): ("photo", name, 0)
      case .file(let name): ("doc", name, 0)
      }
    return HStack(spacing: 5) {
      Image(systemName: icon).font(.caption)
      Text(label).font(.subheadline.weight(.medium)).lineLimit(1)
      if images > 0 {
        Text("\(Image(systemName: "photo")) \(images)").font(.caption).foregroundStyle(.secondary)
      }
    }
    .padding(.horizontal, 8)
    .padding(.vertical, 4)
    .background(.fill.secondary, in: .rect(cornerRadius: 8, style: .continuous))
    .accessibilityElement(children: .combine)
  }

  /// The words, a note's reference among them as its title.
  private func words(_ parts: [MessageAttachments.Part]) -> Text {
    parts.reduce(Text(verbatim: "")) { t, p in
      switch p {
      case .text(let s): Text("\(t)\(Text(verbatim: s))")
      case .note(let id, let excerpt):
        Text("\(t)\(Image(systemName: excerpt ? "text.quote" : "book.closed")) \(Text(verbatim: title(id)).fontWeight(.semibold))")
      }
    }
  }

  /// A note's title, else its first line.
  private func title(_ id: String) -> String {
    guard let n = model.journal.notes.first(where: { $0.id == id }) else { return "Journal note" }
    let first = (n.title ?? "").isEmpty ? (n.text ?? "").split(separator: "\n").first.map(String.init) ?? "" : n.title ?? ""
    return first.trimmingCharacters(in: .whitespaces).isEmpty ? "Untitled note" : first.trimmingCharacters(in: .whitespaces)
  }
}

/// The agent's text: Markdown blocks (paragraphs, headings, lists, quotes, code), inline Markdown inside them. In a
/// chat (`agentId`) the paths in it that are files on the Mac are links (`FileLinks`): a tap hands the file to `onFile`.
struct MarkdownText: View {
  let text: String
  var agentId: String? = nil
  /// Text selection on a long press; off in a chat, where the long press opens the message's menu.
  var selectable = true
  var onFile: (FileLink) -> Void = { _ in }
  @Environment(AppModel.self) private var model
  @State private var links: [String: FileLink] = [:]

  private var blocks: [MarkdownBlock] { MarkdownBlock.parse(text) }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
        switch block {
        case .paragraph(let s):
          Text(inline(s))
        case .heading(let s, let level):
          Text(inline(s))
            .font(level <= 1 ? .title3.weight(.bold) : level == 2 ? .headline : .subheadline.weight(.semibold))
            .padding(.top, 4)
        case .item(let marker, let s, let indent):
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(marker).foregroundStyle(.secondary).monospacedDigit()
            Text(inline(s))
          }
          .padding(.leading, CGFloat(indent) * 16)
        case .quote(let s):
          Text(inline(s))
            .foregroundStyle(.secondary)
            .padding(.leading, 12)
            .overlay(alignment: .leading) { Capsule().fill(.tertiary).frame(width: 3) }
        case .code(let s):
          box(s, wholeCode: true)
        case .table(let s):
          box(s, wholeCode: false)
        }
      }
    }
    .modifier(Selectable(on: selectable))
    .frame(maxWidth: .infinity, alignment: .leading)
    .environment(\.openURL, OpenURLAction { url in
      guard let t = FileLinks.text(of: url) else { return .systemAction }
      if let link = links[t] { onFile(link) }
      return .handled
    })
    .task(id: agentId.map { "\($0)\n\(text)" }) {
      guard let agentId else { return }
      let asked = FileLinks.request(text)
      guard !asked.paths.isEmpty else { return }
      links = await model.fileLinks.links(agentId, paths: asked.paths, bases: asked.bases)
    }
  }

  /// A code block (one line of it, whole, may be a path) or a table, as monospaced text.
  private func box(_ s: String, wholeCode: Bool) -> some View {
    ScrollView(.horizontal, showsIndicators: false) {
      Text(FileLinks.linked(AttributedString(s), links, wholeCode: wholeCode))
        .font(.system(.footnote, design: .monospaced))
        .padding(12)
    }
    .background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 12, style: .continuous))
  }

  private func inline(_ s: String) -> AttributedString {
    Self.style(FileLinks.linked(MarkdownBlock.inline(s), links))
  }

  /// Space and chat rows are buttons. Keep the formatting and link labels inside the row's own action.
  static func preview(_ text: String) -> AttributedString {
    guard let parsed = try? AttributedString(markdown: text) else { return AttributedString(text) }
    var result = AttributedString()
    for (_, range) in parsed.runs[\.presentationIntent] {
      if !result.characters.isEmpty { result.append(AttributedString(" ")) }
      result.append(AttributedString(parsed[range]))
    }
    result.link = nil
    return result
  }

  static func style(_ parsed: AttributedString) -> AttributedString {
    var out = parsed
    // `code`: a touch smaller than the text around it, on a faint fill.
    for run in out.runs where run.inlinePresentationIntent?.contains(.code) == true {
      out[run.range].font = .system(.callout, design: .monospaced)
      out[run.range].backgroundColor = Color.secondary.opacity(0.14)
    }
    return out
  }
}

/// A run of tool calls folded into one row; tap to see each step.
struct StepsRow: View {
  let steps: [ChatMessage]
  @State private var open = false

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Button {
        withAnimation(.snappy) { open.toggle() }
      } label: {
        HStack(spacing: 8) {
          Image(systemName: Self.icon(steps.last?.tool?.name))
            .frame(width: 18)
          Text(steps.count == 1 ? (steps[0].tool?.name ?? "Step") : "\(steps.count) steps")
            .fontWeight(.medium)
          Text(steps.last?.tool?.title ?? "")
            .foregroundStyle(.secondary)
            .lineLimit(1)
          Spacer(minLength: 0)
          Image(systemName: "chevron.right")
            .font(.caption.weight(.semibold))
            .foregroundStyle(.tertiary)
            .rotationEffect(.degrees(open ? 90 : 0))
        }
        .font(.subheadline)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      if open {
        VStack(alignment: .leading, spacing: 6) {
          ForEach(steps) { s in
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Image(systemName: Self.icon(s.tool?.name)).frame(width: 18).foregroundStyle(.secondary)
              Text(s.tool?.name ?? "").fontWeight(.medium)
              Text(s.tool?.title ?? "").foregroundStyle(.secondary).lineLimit(2)
              Spacer(minLength: 0)
              Self.mark(s.tool?.status)
            }
            .font(.footnote)
          }
        }
        .padding(.leading, 2)
        .transition(.opacity)
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .background(.quaternary.opacity(0.45), in: .rect(cornerRadius: 14, style: .continuous))
  }

  static func icon(_ name: String?) -> String {
    switch name ?? "" {
    case "Bash", "BashOutput", "exec_command", "shell", "local_shell": "terminal"
    case "Read", "NotebookRead": "doc.text"
    case "Edit", "MultiEdit", "Write", "NotebookEdit", "apply_patch": "pencil"
    case "Grep", "Glob", "LS": "magnifyingglass"
    case "WebFetch", "WebSearch", "web_search": "globe"
    case "Task", "Agent": "person.2"
    case "TodoWrite", "update_plan": "checklist"
    default: "wrench.and.screwdriver"
    }
  }

  @ViewBuilder static func mark(_ status: String?) -> some View {
    switch status {
    case "ok", "done", "success", "completed": Image(systemName: "checkmark").foregroundStyle(Theme.open)
    case "error", "failed": Image(systemName: "xmark").foregroundStyle(Theme.failed)
    default: EmptyView()
    }
  }
}

/// A question from the agent: its options as big buttons; one tap answers in the terminal on the Mac.
struct QuestionCard: View {
  let message: ChatMessage
  let answered: Bool
  let chosen: Int?
  let enabled: Bool
  let onPick: (Int) -> Void

  private var q: ChatMessage.Question? { message.question }
  private var off: Bool { answered || chosen != nil || !enabled }
  private var picked: Int? { chosen ?? q?.answer.flatMap { a in q?.options?.firstIndex { $0.label == a } } }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if let header = q?.header, !header.isEmpty {
        Text(header.uppercased())
          .font(.caption.weight(.semibold))
          .foregroundStyle(Theme.needs)
          .tracking(0.6)
      }
      Text(q?.text ?? "")
        .font(.body.weight(.medium))
      VStack(spacing: 8) {
        ForEach(Array((q?.options ?? []).enumerated()), id: \.offset) { n, option in
          Button {
            onPick(n)
          } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
              ZStack {
                Circle().fill(picked == n ? Theme.accent : Color.secondary.opacity(0.18))
                if picked == n {
                  Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(.white)
                } else {
                  Text("\(n + 1)").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                }
              }
              .frame(width: 24, height: 24)
              .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
              VStack(alignment: .leading, spacing: 2) {
                Text(option.label).font(.body.weight(.medium))
                if let d = option.description, !d.isEmpty {
                  Text(d).font(.footnote).foregroundStyle(.secondary)
                }
              }
              Spacer(minLength: 0)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.background.secondary, in: .rect(cornerRadius: 14, style: .continuous))
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .disabled(off)
          .opacity(off && picked != n ? 0.55 : 1)
        }
      }
      if answered || chosen != nil {
        Text(q?.answer.map { "Answered: \($0)" } ?? "Answered")
          .font(.footnote)
          .foregroundStyle(.secondary)
      } else if !enabled {
        Text("Open this chat on your Mac to answer.")
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
    }
    .padding(16)
    .background {
      RoundedRectangle(cornerRadius: 20, style: .continuous)
        .fill(.quaternary.opacity(0.35))
        .strokeBorder(off ? Color.clear : Theme.needs.opacity(0.5), lineWidth: 1)
    }
  }
}

/// Three dots while the chat works.
struct TypingDots: View {
  var body: some View {
    HStack(spacing: 5) {
      ForEach(0..<3) { i in
        Circle()
          .fill(.secondary)
          .frame(width: 7, height: 7)
          .phaseAnimator([0.3, 1.0]) { dot, o in dot.opacity(o) } animation: { _ in
            .easeInOut(duration: 0.6).delay(Double(i) * 0.18)
          }
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
    .background(.quaternary.opacity(0.45), in: .capsule)
    .accessibilityLabel("Working")
  }
}

private struct Selectable: ViewModifier {
  let on: Bool
  func body(content: Content) -> some View {
    if on { content.textSelection(.enabled) } else { content }
  }
}

/// The agent's text in a chat. The newest one, when it arrived alone while you watch (`typed`), comes out in half a
/// second, as Happy and Telegram show a reply arriving: Claude Code hands the Mac a block of its answer only when the
/// block is done (ChatText).
struct AgentText: View {
  let text: String
  let agentId: String
  let typed: Bool
  let done: () -> Void
  let onFile: (FileLink) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var start = Date.now

  var body: some View {
    if typed && !reduceMotion {
      // no file links while it types: they would be looked up for every frame's text
      TimelineView(.animation) { ctx in
        MarkdownText(text: ChatText.revealed(text, elapsed: ctx.date.timeIntervalSince(start)), selectable: false)
      }
      .task {
        try? await Task.sleep(for: .seconds(ChatText.revealDuration(text.count)))
        done()
      }
    } else {
      MarkdownText(text: text, agentId: agentId, selectable: false, onFile: onFile)
    }
  }
}

/// A message opened by Select Text.
struct SelectableMessage: Identifiable {
  let id = UUID()
  let text: String
}

/// A long press on a message: it lifts on a rounded card (a bubble as itself) with Copy, Select Text and Share, as in
/// chat apps.
struct MessageMenu: ViewModifier {
  let text: String
  let bubble: Bool
  @Binding var selecting: SelectableMessage?
  /// Remember This… (an AJournal entry from the message), where the Mac has it on
  var remember: (() -> Void)? = nil

  func body(content: Content) -> some View {
    // the agent's text has no bubble: the card around it reaches a little past the text, the layout stays
    let inset: CGFloat = bubble ? 0 : 10
    content
      .padding(inset)
      .background(bubble ? Color.clear : Color(.systemBackground))
      .contentShape(.contextMenuPreview, .rect(cornerRadius: bubble ? 20 : 18, style: .continuous))
      .contextMenu {
        Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
        Button("Select Text", systemImage: "selection.pin.in.out") { selecting = SelectableMessage(text: text) }
        ShareLink(item: text) { Label("Share", systemImage: "square.and.arrow.up") }
        if let remember { Button("Remember This…", systemImage: "bookmark", action: remember) }
      }
      .padding(-inset)
  }
}

/// Select Text: the message in a sheet where any part of it can be selected and copied.
struct SelectTextSheet: View {
  let text: String
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      SelectableTextView(text: ChatText.forSelection(text))
        .navigationTitle("Select Text")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .confirmationAction) {
            Button("Done", systemImage: "checkmark") { dismiss() }
          }
        }
    }
    .presentationDetents([.medium, .large])
  }
}

/// SwiftUI's Text selects only all of itself; a read-only UITextView selects any part.
private struct SelectableTextView: UIViewRepresentable {
  let text: String

  func makeUIView(context: Context) -> UITextView {
    let v = UITextView()
    v.isEditable = false
    v.isSelectable = true
    v.backgroundColor = .clear
    v.textContainerInset = UIEdgeInsets(top: 16, left: 14, bottom: 24, right: 14)
    v.adjustsFontForContentSizeCategory = true
    v.accessibilityIdentifier = "select-text"
    return v
  }

  func updateUIView(_ v: UITextView, context: Context) {
    v.attributedText = Self.styled(text)
  }

  /// Inline Markdown as fonts (bold, italic, code), the markers gone; lines and blank lines as written.
  static func styled(_ text: String) -> NSAttributedString {
    let body = UIFont.preferredFont(forTextStyle: .body)
    let parsed = (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
      ?? AttributedString(text)
    let out = NSMutableAttributedString()
    for run in parsed.runs {
      let intent = run.inlinePresentationIntent ?? []
      var font = body
      if intent.contains(.code) {
        font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 15, weight: .regular))
      } else {
        var traits: UIFontDescriptor.SymbolicTraits = []
        if intent.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
        if intent.contains(.emphasized) { traits.insert(.traitItalic) }
        if !traits.isEmpty, let d = body.fontDescriptor.withSymbolicTraits(traits) { font = UIFont(descriptor: d, size: 0) }
      }
      out.append(NSAttributedString(string: String(parsed[run.range].characters), attributes: [.font: font, .foregroundColor: UIColor.label]))
    }
    return out
  }
}
