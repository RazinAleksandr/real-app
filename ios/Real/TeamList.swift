import RealKit
import SwiftUI

/// The Map's Team view (web map/TeamView.jsx on the phone page): one lead chat and the work it gave out, in the order a
/// person needs it: what waits for you first, what nobody touched for a day behind one row. Rows and lead chats keep
/// their places while it is open (`settle`). A tap on a row opens the chat's card, as on the Map.
struct TeamList: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dynamicTypeSize) private var type
  let teams: [Team]
  /// Whose team the person picked; nil: the first one when Team opened.
  @Binding var lead: String?
  let open: (String) -> Void

  /// Whether a lead's old chats show, once the person said so.
  @State private var older: [String: Bool] = [:]
  @State private var order = Order()
  /// A row's first line: its status dot and the branch of the tree stand on its middle.
  @ScaledMetric(relativeTo: .subheadline) private var line: CGFloat = 20

  /// The trunk's x, under the middle of the lead's dot, and how far its branches reach.
  private static let trunk: CGFloat = 19
  private static let reach: CGFloat = 40
  private static let top: CGFloat = 8

  /// The order on the screen. A class, so that drawing can note it without drawing again; a new one = a fresh order.
  private final class Order {
    var first: String?
    var leads: [Bool: [String]]?
    var rows: [String: [TeamGroup: [String]]] = [:]
    /// Leads whose chats were all old when they first showed: one folded row would be an empty screen.
    var alone: [String: Bool] = [:]
  }

  private enum Item: Identifiable {
    case head(TeamGroup, Int)
    case row(Team.Helper)
    case older(Int, open: Bool)
    var id: String {
      switch self {
      case .head(let g, _): "head-\(g)"
      case .row(let h): h.id
      case .older: "older"
      }
    }
  }

  /// The lead chats: first the teams where someone waits or works, then by their last activity.
  private func sorted() -> [Team] {
    let groups = settle(teams, group: \.isActive, time: \.last, before: order.leads)
    order.leads = groups.mapValues { $0.map(\.id) }
    let list = (groups[true] ?? []) + (groups[false] ?? [])
    if !list.contains(where: { $0.id == order.first }) { order.first = list.first?.id }
    return list
  }

  private func items(_ team: Team, now: Date) -> [Item] {
    let groups = settle(team.helpers, group: { $0.group(now: now.timeIntervalSince1970 * 1000) }, time: \.last, before: order.rows[team.id])
    order.rows[team.id] = groups.mapValues { $0.map(\.id) }
    let alone = order.alone[team.id] ?? (Array(groups.keys) == [.older])
    order.alone[team.id] = alone
    let open = older[team.id] ?? alone
    return TeamGroup.allCases.flatMap { g -> [Item] in
      guard let rows = groups[g] else { return [] }
      if g == .older { return [.older(rows.count, open: open)] + (open ? rows.map(Item.row) : []) }
      return [.head(g, rows.count)] + rows.map(Item.row)
    }
  }

  var body: some View {
    let teams = sorted()
    if let team = teams.first(where: { $0.id == lead }) ?? teams.first(where: { $0.id == order.first }) {
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          if teams.count > 1 { leads(teams, shown: team) }
          head(team)
          TimelineView(.everyMinute) { _ in
            // the timeline's own date is the start of the minute, up to a minute ago
            let now = Date.now
            let items = items(team, now: now)
            LazyVStack(alignment: .leading, spacing: 0) {
              ForEach(items) { i in item(i, team: team.id, last: i.id == items.last?.id, now: now) }
            }
          }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
      }
      .accessibilityIdentifier("team-list")
      .onDisappear { order = Order() }  // back from a chat or another tab: a fresh order
    }
  }

  // MARK: the lead

  /// With several teams: whose to show.
  private func leads(_ teams: [Team], shown: Team) -> some View {
    ScrollView(.horizontal) {
      HStack(spacing: 8) {
        ForEach(teams) { t in
          let on = t.id == shown.id
          Button {
            lead = t.id
          } label: {
            HStack(spacing: 6) {
              Text(t.lead.title).font(.subheadline.weight(.semibold))
              Text("\(t.helpers.count)").font(.subheadline).opacity(0.65)
            }
            .foregroundStyle(on ? Color(.systemBackground) : .primary)
            .padding(.horizontal, 14)
            .frame(minHeight: 36)
            .background(on ? AnyShapeStyle(Color.primary) : AnyShapeStyle(Color(.secondarySystemBackground)), in: .capsule)
            .contentShape(.capsule)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("\(t.lead.title), \(Self.chats(t))")
          .accessibilityAddTraits(on ? .isSelected : [])
          .accessibilityIdentifier("team-\(t.id)")
        }
      }
      .padding(.horizontal, 16)
    }
    .scrollIndicators(.hidden)
    .padding(.horizontal, -16)
    .padding(.bottom, 12)
  }

  private static func chats(_ t: Team) -> String { "\(t.helpers.count) \(t.helpers.count == 1 ? "chat" : "chats")" }

  private func head(_ team: Team) -> some View {
    Button {
      open(team.id)
    } label: {
      HStack(alignment: .top, spacing: 10) {
        StatusDot(status: team.lead.dot, size: 10).frame(height: line)
        VStack(alignment: .leading, spacing: 3) {
          Text(team.lead.title).font(.headline)
          Text("\(Self.chats(team)) · \(team.summary)").font(.footnote).foregroundStyle(.secondary)
        }
        .multilineTextAlignment(.leading)
        Spacer(minLength: 0)
      }
      .padding(14)
      .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color(.separator)) }
      .contentShape(.rect(cornerRadius: 12))
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("team-lead")
  }

  // MARK: rows

  @ViewBuilder
  private func item(_ i: Item, team: String, last: Bool, now: Date) -> some View {
    switch i {
    case .head(let group, let n):
      HStack(spacing: 5) {
        Text(group.label).fontWeight(.semibold)
        Text("\(n)")
      }
      .font(.footnote)
      .foregroundStyle(group == .needs ? Theme.needsText : group == .failed ? Theme.failed : .secondary)
      .padding(.leading, Self.reach + 10)
      .padding(.top, 18)
      .padding(.bottom, 2)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(alignment: .leading) { rail(branch: false, last: false) }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
    case .row(let h):
      Button {
        open(h.id)
      } label: {
        row(h, now: now).background(alignment: .leading) { rail(branch: true, last: last) }
      }
      .buttonStyle(.plain)
      .accessibilityElement(children: .combine)
      .accessibilityLabel(spoken(h, now: now))
      .accessibilityIdentifier("helper-\(h.id)")
    case .older(let n, let open):
      Button {
        older[team] = !open
      } label: {
        Text(open ? "Show fewer" : "Show \(n) older")
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .frame(minHeight: line)
          .padding(.top, Self.top)
          .padding(.bottom, Self.top + 8)
          .padding(.leading, Self.reach + 10)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(.rect)
          .background(alignment: .leading) { rail(branch: true, last: last) }
      }
      .buttonStyle(.plain)
    }
  }

  private func row(_ h: Team.Helper, now: Date) -> some View {
    let big = type.isAccessibilitySize
    return HStack(alignment: .top, spacing: 9) {
      StatusDot(status: h.agent.dot).frame(height: line)
      VStack(alignment: .leading, spacing: 2) {
        if big {
          Text(h.agent.title).font(.subheadline.weight(.medium)).lineLimit(2)
          place(h.agent)
          when(h, now: now)
        } else {
          HStack(spacing: 8) {
            Text(h.agent.title).font(.subheadline.weight(.medium)).layoutPriority(1)
            place(h.agent)
            Spacer(minLength: 4)
            when(h, now: now).fixedSize()
          }
          .lineLimit(1)
          .frame(minHeight: line)
        }
        if let says = h.says, !says.isEmpty {
          Text(MarkdownText.preview(says))
            .font(.footnote)
            .foregroundStyle(h.work == .needs || h.work == .failed ? .primary : .secondary)
            .lineLimit(big ? 3 : 1)
        }
      }
      .multilineTextAlignment(.leading)
      Spacer(minLength: 0)
    }
    .padding(.vertical, Self.top)
    .padding(.leading, Self.reach + 6)
    .contentShape(.rect)
  }

  private func place(_ a: Agent) -> some View {
    HStack(spacing: 5) {
      RoundedRectangle(cornerRadius: 2).fill(model.accent(a.spaceId)).frame(width: 7, height: 7)
      Text(placeName(a))
    }
    .font(.caption)
    .foregroundStyle(.secondary)
    .lineLimit(1)
  }

  /// Its project; a chat of the Space itself: the Space.
  private func placeName(_ a: Agent) -> String {
    let space = model.space(a.spaceId)
    return a.projectId == nil ? space?.title ?? "" : model.projectTitle(space, a.projectId)
  }

  private func when(_ h: Team.Helper, now: Date) -> some View {
    Text(h.when { mapAge($0, now: now) })
      .font(.caption)
      .monospacedDigit()
      .foregroundStyle(h.work == .needs ? Theme.needsText : .secondary)
  }

  private func spoken(_ h: Team.Helper, now: Date) -> String {
    let says = h.says.map { String(MarkdownText.preview($0).characters) }
    return [h.agent.title, h.work.label, h.when { Theme.spoken($0, now: now) }, placeName(h.agent), says].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
  }

  /// The tree on the left: the trunk from the lead, and a branch to this row's dot.
  private func rail(branch: Bool, last: Bool) -> some View {
    let y = Self.top + line / 2
    return Canvas { ctx, size in
      var p = Path()
      p.move(to: CGPoint(x: Self.trunk, y: 0))
      p.addLine(to: CGPoint(x: Self.trunk, y: last ? y - 8 : size.height))
      if branch {
        p.move(to: CGPoint(x: Self.trunk, y: y - 8))
        p.addQuadCurve(to: CGPoint(x: Self.trunk + 8, y: y), control: CGPoint(x: Self.trunk, y: y))
        p.addLine(to: CGPoint(x: Self.reach, y: y))
      }
      ctx.stroke(p, with: .color(.secondary.opacity(0.6)), lineWidth: 1.4)
    }
    .frame(width: Self.reach)
    .accessibilityHidden(true)
  }
}
