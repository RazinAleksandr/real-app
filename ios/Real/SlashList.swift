import RealKit
import SwiftUI

/// "/" in the composer: the chat's commands and skills (GET /api/agents/:id/commands), narrowed as you type. A tap puts
/// "/name " in the message; nothing is sent until you tap send.
struct SlashList: View {
  let commands: [SlashCommand]
  /// What follows the "/"
  let query: String
  let pick: (SlashCommand) -> Void

  /// Names that start with the query (or a plugin's name part does), then names that contain it, then, from three
  /// letters on, the ones that say it in their description.
  static func matches(_ all: [SlashCommand], _ query: String) -> [SlashCommand] {
    let q = query.lowercased()
    guard !q.isEmpty else { return all }
    var seen = Set<String>()
    func pass(_ test: (SlashCommand) -> Bool) -> [SlashCommand] {
      let hits = all.filter { !seen.contains($0.id) && test($0) }
      seen.formUnion(hits.map(\.id))
      return hits
    }
    let starts = pass { $0.name.lowercased().hasPrefix(q) || $0.name.lowercased().contains(":" + q) }
    let inName = pass { $0.name.lowercased().contains(q) }
    let inText = q.count < 3 ? [] : pass { $0.description?.lowercased().contains(q) ?? false }
    return starts + inName + inText
  }

  /// "/Compact now" → "/compact now" when the keyboard capitalized a known command.
  static func canonical(_ text: String, in commands: [SlashCommand]?) -> String {
    guard text.hasPrefix("/"), let commands else { return text }
    let word = String(text.dropFirst().prefix { !$0.isWhitespace })
    guard let c = commands.first(where: { $0.name.caseInsensitiveCompare(word) == .orderedSame }), c.name != word else { return text }
    return "/" + c.name + text.dropFirst(1 + word.count)
  }

  var body: some View {
    let list = Self.matches(commands, query)
    if !list.isEmpty {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(list) { c in
            Button { pick(c) } label: { SlashRow(command: c) }
              .buttonStyle(.plain)
            if c.id != list.last?.id { Divider().padding(.leading, 16) }
          }
        }
        .padding(.vertical, 4)
      }
      .frame(height: min(CGFloat(list.count) * 54 + 8, 286))
      .scrollBounceBehavior(.basedOnSize)
      .clipShape(.rect(cornerRadius: 22))
      .glassEffect(.regular, in: .rect(cornerRadius: 22))
      .padding(.horizontal, 12)
    }
  }
}

private struct SlashRow: View {
  let command: SlashCommand

  var body: some View {
    HStack(spacing: 10) {
      VStack(alignment: .leading, spacing: 2) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text("/" + command.name)
            .font(.system(.callout, design: .monospaced).weight(.semibold))
            .lineLimit(1)
          if let a = command.args, !a.isEmpty {
            Text(a).font(.system(.caption, design: .monospaced)).foregroundStyle(.tertiary).lineLimit(1)
          }
        }
        if let d = command.description, !d.isEmpty {
          Text(d).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
        }
      }
      Spacer(minLength: 8)
      if let badge {
        Text(badge)
          .font(.caption2.weight(.semibold))
          .foregroundStyle(.secondary)
          .padding(.horizontal, 7)
          .padding(.vertical, 3)
          .background(.quaternary, in: .capsule)
          .lineLimit(1)
      }
    }
    .padding(.horizontal, 16)
    .frame(minHeight: 54)
    .contentShape(.rect)
  }

  /// Where it comes from, for all but the agent's own commands: a skill, the project's, yours, a plugin's.
  private var badge: String? {
    let plugin = command.source.flatMap { ["user", "project", "builtin"].contains($0) ? nil : $0 }
    switch command.kind {
    case "builtin": return nil
    case "skill": return plugin ?? "skill"
    case "prompt": return "prompt"
    default: return plugin ?? (command.source == "project" ? "project" : "custom")
    }
  }
}
