import RealKit
import SwiftUI

/// The Map's Team view (web map/TeamView.jsx on the phone page): one lead chat and the work it gave out, in the order a
/// person needs it (what waits for you first). A tap on a row opens the chat's card, as on the Map.
struct TeamList: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dynamicTypeSize) private var type
  /// The largest first.
  let teams: [Team]
  /// Whose team shows; nil: the first.
  @Binding var lead: String?
  let open: (String) -> Void

  @State private var all = false
  /// A row's first line: its status dot and the branch of the tree stand on its middle.
  @ScaledMetric(relativeTo: .subheadline) private var line: CGFloat = 20

  /// Reported ones beyond these fold into one row.
  private static let more = 5
  /// The trunk's x, under the middle of the lead's dot, and how far its branches reach.
  private static let trunk: CGFloat = 19
  private static let reach: CGFloat = 40
  private static let top: CGFloat = 8

  private enum Item: Identifiable {
    case head(Work, Int)
    case row(Team.Helper)
    case more(Int)
    var id: String {
      switch self {
      case .head(let w, _): "head-\(w)"
      case .row(let h): h.id
      case .more: "more"
      }
    }
  }

  private func items(_ team: Team) -> [Item] {
    Work.allCases.flatMap { w -> [Item] in
      let work = team.helpers.filter { $0.work == w }
      if work.isEmpty { return [] }
      let fold = !all && w == .reported && work.count > Self.more + 1
      return [.head(w, work.count)] + (fold ? work.prefix(Self.more) : work[...]).map(Item.row) + (fold ? [.more(work.count - Self.more)] : [])
    }
  }

  var body: some View {
    if let team = teams.first(where: { $0.id == lead }) ?? teams.first {
      let items = items(team)
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          if teams.count > 1 { leads(team) }
          head(team)
          TimelineView(.everyMinute) { _ in
            // the timeline's own date is the start of the minute, up to a minute ago
            let now = Date.now
            LazyVStack(alignment: .leading, spacing: 0) {
              ForEach(items) { i in item(i, last: i.id == items.last?.id, now: now) }
            }
          }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
      }
      .accessibilityIdentifier("team-list")
    }
  }

  // MARK: the lead

  /// With several teams: whose to show.
  private func leads(_ shown: Team) -> some View {
    ScrollView(.horizontal) {
      HStack(spacing: 8) {
        ForEach(teams) { t in
          let on = t.id == shown.id
          Button {
            (lead, all) = (t.id, false)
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
  private func item(_ i: Item, last: Bool, now: Date) -> some View {
    switch i {
    case .head(let work, let n):
      HStack(spacing: 5) {
        Text(work.label).fontWeight(.semibold)
        Text("\(n)")
      }
      .font(.footnote)
      .foregroundStyle(work == .needs ? Theme.needsText : work == .failed ? Theme.failed : .secondary)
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
    case .more(let n):
      Button {
        all = true
      } label: {
        Text("Show \(n) more")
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
