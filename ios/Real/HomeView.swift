import RealKit
import SwiftUI

/// The Mac's chats: the ones waiting for you first, then the ones at work, then the rest by Space.
struct HomeView: View {
  @Environment(AppModel.self) private var model
  @State private var path: [String] = []
  @State private var query = ""
  @State private var confirmForget = false

  private struct Group: Identifiable {
    let id: String
    let title: String
    let agents: [Agent]
  }

  private var groups: [Group] {
    let q = query.trimmingCharacters(in: .whitespaces).lowercased()
    let all = model.agents
      .filter { $0.archived != true }
      .filter { q.isEmpty || $0.title.lowercased().contains(q) || ($0.lastPrompt ?? "").lowercased().contains(q) }
      .sorted { ($0.lastActive ?? 0) > ($1.lastActive ?? 0) }
    var out: [Group] = []
    let waiting = all.filter { $0.status == "needs_input" }
    let working = all.filter { $0.status == "working" }
    if !waiting.isEmpty { out.append(Group(id: "waiting", title: "Waiting for you", agents: waiting)) }
    if !working.isEmpty { out.append(Group(id: "working", title: "Working", agents: working)) }
    let rest = all.filter { $0.status != "needs_input" && $0.status != "working" }
    let order = model.spaces.map(\.id)
    let bySpace = Dictionary(grouping: rest) { $0.spaceId.flatMap { order.contains($0) ? $0 : nil } ?? "" }
    for sid in order + [""] {
      guard let list = bySpace[sid], !list.isEmpty else { continue }
      out.append(Group(id: "s:\(sid)", title: model.space(sid)?.title ?? "Other", agents: list))
    }
    return out
  }

  var body: some View {
    NavigationStack(path: $path) {
      List {
        ForEach(groups) { g in
          Section {
            ForEach(g.agents) { a in
              NavigationLink(value: a.id) {
                AgentRow(agent: a, space: model.space(a.spaceId), showSpace: !g.id.hasPrefix("s:"))
              }
            }
          } header: {
            // No header when every chat is outside the Spaces ("Other" alone says nothing).
            if groups.count > 1 || g.id != "s:" {
              Text(g.title)
                .foregroundStyle(g.id == "waiting" ? Theme.needs : .secondary)
            }
          }
        }
      }
      .listStyle(.plain)
      .overlay {
        if model.isReady && model.agents.isEmpty {
          ContentUnavailableView(
            "No chats yet", systemImage: "bubble.left.and.text.bubble.right",
            description: Text("Chats you start on your Mac show up here."))
        } else if !query.isEmpty && groups.isEmpty {
          ContentUnavailableView.search(text: query)
        }
      }
      .searchable(text: $query, prompt: "Search chats")
      .refreshable { await model.refresh() }
      .navigationTitle("Real")
      .navigationSubtitle(subtitle)
      .navigationDestination(for: String.self) { id in ChatView(agentId: id) }
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Menu {
            Section(model.macName) {
              Button("Pair with Another Mac", systemImage: "qrcode.viewfinder", role: .destructive) { confirmForget = true }
            }
          } label: {
            Image(systemName: "laptopcomputer")
          }
        }
      }
      .confirmationDialog("Pair with another Mac?", isPresented: $confirmForget, titleVisibility: .visible) {
        Button("Forget \(model.macName)", role: .destructive) { model.forget() }
      } message: {
        Text("This iPhone stops reaching \(model.macName). Remove it there too, in Real → Remote.")
      }
      .safeAreaInset(edge: .top, spacing: 0) { ConnectionBanner() }
      #if DEBUG
        .onAppear { if let id = Fixtures.open, path.isEmpty { path = [id] } }
      #endif
    }
  }

  private var subtitle: String {
    let waiting = model.agents.filter { $0.status == "needs_input" && $0.archived != true }.count
    if !model.isReady { return model.macName }
    return waiting > 0 ? "\(model.macName) · \(waiting) waiting" : model.macName
  }
}

private struct AgentRow: View {
  let agent: Agent
  let space: Space?
  /// Off under the chat's own Space header.
  let showSpace: Bool

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      StatusDot(status: agent.status)
        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
      VStack(alignment: .leading, spacing: 3) {
        HStack(alignment: .firstTextBaseline) {
          Text(agent.title)
            .font(.body.weight(.semibold))
            .lineLimit(1)
          if agent.isCodex {
            Text("Codex")
              .font(.caption2.weight(.semibold))
              .foregroundStyle(.secondary)
              .padding(.horizontal, 5)
              .padding(.vertical, 1)
              .background(.quaternary, in: .capsule)
          }
          Spacer(minLength: 8)
          TimelineView(.everyMinute) { ctx in
            Text(Theme.ago(agent.lastActiveDate, now: ctx.date))
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .monospacedDigit()
          }
        }
        if let prompt = agent.lastPrompt, !prompt.isEmpty {
          Text(prompt)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        }
        if let place {
          Text(place)
            .font(.caption)
            .foregroundStyle(.tertiary)
            .lineLimit(1)
        }
      }
    }
    .padding(.vertical, 4)
  }

  private var place: String? {
    let project = agent.projectId.flatMap { pid in space?.projects?.first { $0.id == pid }?.title }
    let parts = [showSpace ? space?.title : nil, project].compactMap { $0 }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}

/// While the session to the Mac is not ready: why, in a glass capsule under the title.
struct ConnectionBanner: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    if let text {
      HStack(spacing: 8) {
        ProgressView().controlSize(.small)
        Text(text).font(.footnote.weight(.medium))
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 8)
      .glassEffect(.regular, in: .capsule)
      .padding(.vertical, 6)
      .transition(.move(edge: .top).combined(with: .opacity))
    }
  }

  private var text: String? {
    switch model.relay?.state {
    case .ready, .none, .failed, .stopped: nil
    case .waiting: "\(model.macName) is offline · waiting"
    default: "Connecting to \(model.macName)…"
    }
  }
}
