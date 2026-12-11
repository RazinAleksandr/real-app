import RealKit
import SwiftUI

/// What you wrote: a bubble on the right. A dim one until the transcript has it.
struct UserBubble: View {
  let text: String
  var pending = false

  var body: some View {
    HStack {
      Spacer(minLength: 52)
      // grey, as in chat apps: colour in Real means a status (blue is working)
      Text(text)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 20, style: .continuous))
        .textSelection(.enabled)
    }
    .opacity(pending ? 0.55 : 1)
  }
}

/// The agent's text: Markdown blocks (paragraphs, headings, lists, quotes, code), inline Markdown inside them.
struct MarkdownText: View {
  let text: String

  private enum Block: Hashable {
    case paragraph(String)
    case heading(String, Int)
    case item(String, String, Int)  // marker, text, indent
    case quote(String)
    case code(String)
    case table(String)
  }

  private var blocks: [Block] {
    var out: [Block] = []
    var para: [String] = []
    var code: [String]?
    var table: [String] = []
    func flush() {
      if !para.isEmpty { out.append(.paragraph(para.joined(separator: "\n"))) }
      if !table.isEmpty { out.append(.table(table.joined(separator: "\n"))) }
      para = []
      table = []
    }
    for raw in text.split(separator: "\n", omittingEmptySubsequences: false) {
      let line = String(raw)
      let t = line.trimmingCharacters(in: .whitespaces)
      if t.hasPrefix("```") {
        if let c = code {
          out.append(.code(c.joined(separator: "\n")))
          code = nil
        } else {
          flush()
          code = []
        }
        continue
      }
      if code != nil {
        code!.append(line)
        continue
      }
      if t.isEmpty {
        flush()
        continue
      }
      if t.hasPrefix("|") {
        if !para.isEmpty { out.append(.paragraph(para.joined(separator: "\n"))); para = [] }
        table.append(t)
        continue
      }
      if let m = t.wholeMatch(of: #/(#{1,6})\s+(.+)/#) {
        flush()
        out.append(.heading(String(m.2), m.1.count))
        continue
      }
      if let m = line.wholeMatch(of: #/(\s*)([-*+]|\d+[.)])\s+(.+)/#) {
        flush()
        let marker = m.2.first?.isNumber == true ? String(m.2) : "•"
        out.append(.item(marker, String(m.3), min(m.1.count / 2, 3)))
        continue
      }
      if t.hasPrefix(">") {
        flush()
        out.append(.quote(String(t.drop { $0 == ">" || $0 == " " })))
        continue
      }
      para.append(line)
    }
    if let c = code { out.append(.code(c.joined(separator: "\n"))) }
    flush()
    return out
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
        switch block {
        case .paragraph(let s):
          Text(Self.inline(s))
        case .heading(let s, let level):
          Text(Self.inline(s))
            .font(level <= 1 ? .title3.weight(.bold) : level == 2 ? .headline : .subheadline.weight(.semibold))
            .padding(.top, 4)
        case .item(let marker, let s, let indent):
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(marker).foregroundStyle(.secondary).monospacedDigit()
            Text(Self.inline(s))
          }
          .padding(.leading, CGFloat(indent) * 16)
        case .quote(let s):
          Text(Self.inline(s))
            .foregroundStyle(.secondary)
            .padding(.leading, 12)
            .overlay(alignment: .leading) { Capsule().fill(.tertiary).frame(width: 3) }
        case .code(let s), .table(let s):
          ScrollView(.horizontal, showsIndicators: false) {
            Text(s)
              .font(.system(.footnote, design: .monospaced))
              .padding(12)
          }
          .background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 12, style: .continuous))
        }
      }
    }
    .textSelection(.enabled)
    .frame(maxWidth: .infinity, alignment: .leading)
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

  static func inline(_ s: String) -> AttributedString {
    var out =
      (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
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
