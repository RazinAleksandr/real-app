import RealKit
import SwiftUI

/// New chat: a page for the first message. Where it goes is the title (Space and project, as "To:" in Mail); over the
/// keyboard stand the agent with its account, the folder it runs in, and Start. Each opens its own list
/// (NewChatPickers.swift), and each starts at what this project most likely needs, so opening it from a project, writing
/// and Start is all there is to do. Start runs it on the Mac and opens it here.
struct NewChatSheet: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  let start: AppModel.NewChat

  @State private var prompt = ""
  @State private var name = ""
  /// The name's field is out (More → Add a Name).
  @State private var naming = false
  @State private var spaceId: String?
  @State private var projectId: String?
  @State private var folder = RunFolder.root
  @State private var agentKind = "claude"
  /// The account picked for this chat; nil: the Space's.
  @State private var accountId: String?
  /// The accounts on the Space's computer (`GET /api/accounts`); empty until they come, or from a Mac without it.
  @State private var known: [Space.Account] = []
  @State private var busy = false
  @State private var error: String?
  /// Start was refused: the agent hasn't trusted the folder yet (asked as Trust and Start).
  @State private var untrusted: APIError?
  @State private var picking: Pick?
  /// A list was opened: the keyboard comes back when it closes.
  @State private var picked = false
  @State private var discarding = false
  @FocusState private var focus: Field?

  private enum Field { case prompt, name }
  private enum Pick: String { case place, agent, folder }

  private var spaces: [Space] { model.spaces.filter { !$0.isOther } }
  private var space: Space? { spaces.first { $0.id == spaceId } }
  private var project: Project? { space?.projects?.first { $0.id == projectId } }
  /// The agent picked, while this Space's Mac offers it; else Claude Code.
  private var kind: String { space?.offers(agentKind) == true ? agentKind : "claude" }
  private var agentName: String { AgentKind.name(kind) }
  private var accounts: [Space.Account] { space?.accounts(of: kind, known: known) ?? [] }
  private var account: Space.Account? { accounts.first { $0.id == accountId && accountId != nil } ?? accounts.first }
  /// Several agents or accounts: there is something to pick.
  private var picksAgent: Bool { (space?.agentKinds.count ?? 1) > 1 || accounts.count > 1 }
  private var trimmedPrompt: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var online: Bool { model.isReachable(spaceId) }
  private var canStart: Bool { space != nil && !busy && online }
  /// Something was written here: closing asks first.
  private var written: Bool { (!trimmedPrompt.isEmpty && prompt != start.prompt) || (!trimmedName.isEmpty && name != start.name) }

  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        if let note = start.note { NoteLine(note: note) }
        if naming { nameField }
        message
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      .safeAreaInset(edge: .bottom, spacing: 0) { bar }
      .background(
        PageEvents(asks: written && !busy, ask: { discarding = true }) {
          // back from a list: only once it is gone, else the bar stays behind the keyboard that comes up
          if picked { (picked, focus) = (false, .prompt) }
        }
      )
      .onChange(of: picking) { _, now in if now != nil { (picked, focus) = (true, nil) } }
      .navigationTitle("New Chat")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", systemImage: "xmark", role: .cancel, action: close)
            .disabled(busy)
            // from the button that asked; a swipe down asks the same
            .confirmationDialog("Discard this message?", isPresented: $discarding, titleVisibility: .visible) {
              Button("Discard", role: .destructive) { dismiss() }
              Button("Keep Writing", role: .cancel) { focus = .prompt }
            }
        }
        ToolbarItem(placement: .principal) {
          PlaceTitle(space: space, project: project) { picking = .place }.disabled(busy)
        }
        ToolbarItem(placement: .primaryAction) {
          Menu("More", systemImage: "ellipsis") {
            Button(naming ? "Edit Name" : "Add a Name", systemImage: "character.cursor.ibeam") {
              withAnimation(.snappy) { naming = true }
              focus = .name
            }
            Text("Without one, \(agentName) names the chat.")
          }
          .disabled(busy)
        }
      }
      // in this sheet, not a second one over it (HIG: one sheet at a time)
      .navigationDestination(item: $picking) { pick in
        switch pick {
        case .place:
          PlacePicker(spaceId: spaceId, projectId: projectId) { place($0, $1) }
        case .agent:
          if let space { AgentPicker(space: space, known: known, kind: kind, account: account) { choose($0, $1) } }
        case .folder:
          if let space, let project {
            FolderPicker(space: space, project: project, agentKind: kind, folder: folder) { folder = $0 }
          }
        }
      }
    }
    .interactiveDismissDisabled(busy || written)
    .onAppear(perform: open)
    .task(id: spaceId) { await load() }
    // a worktree removed on the Mac while this is open
    .onChange(of: project?.checkouts) { _, _ in if !folder.isOffered(in: project) { folder = defaultFolder } }
    #if DEBUG
      .task {
        if let p = Fixtures.newChatPick { picking = Pick(rawValue: p) }
        guard Fixtures.newChat != nil, Fixtures.create else { return }
        if name.isEmpty && prompt.isEmpty { name = "try-codex" }
        try? await Task.sleep(for: .seconds(1.5))
        await create()
      }
    #endif
  }

  // MARK: the message

  private var message: some View {
    TextEditor(text: $prompt)
      .font(.title3)
      .scrollContentBackground(.hidden)
      .focused($focus, equals: .prompt)
      .disabled(busy)
      .padding(.horizontal, 15)
      .padding(.top, 8)
      .overlay(alignment: .topLeading) {
        if prompt.isEmpty {
          VStack(alignment: .leading, spacing: 6) {
            Text(start.note == nil ? "What should it do?" : "What should it do with the note?").font(.title3)
            Text("Or start without a message and write in the chat.").font(.subheadline)
          }
          .foregroundStyle(Color(.placeholderText))
          .padding(.horizontal, 20)
          .padding(.top, 16)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
        }
      }
      .accessibilityLabel(start.note == nil ? "What should it do?" : "What should it do with the note?")
      .accessibilityHint("The first message. Optional.")
      .accessibilityIdentifier("new-chat-message")
  }

  private var nameField: some View {
    VStack(spacing: 0) {
      HStack {
        TextField("Name", text: $name)
          .font(.headline)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .submitLabel(.next)
          .focused($focus, equals: .name)
          .onSubmit { focus = .prompt }
        Button("Remove Name", systemImage: "xmark.circle.fill") {
          withAnimation(.snappy) { (name, naming) = ("", false) }
          focus = .prompt
        }
        .labelStyle(.iconOnly)
        .foregroundStyle(.tertiary)
        .frame(width: 44, height: 44)
        .contentShape(.rect)
        .padding(.trailing, -12)
      }
      .buttonStyle(.plain)
      .disabled(busy)
      Divider()
    }
    .padding(.horizontal, 20)
  }

  // MARK: over the keyboard

  /// What is in the way, then the agent, the folder and Start; at the largest text sizes one under another.
  private var bar: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let error {
        NewChatNotice(text: error, color: Theme.failed)
      } else if let hint {
        NewChatNotice(text: hint, color: Theme.needs)
      }
      if typeSize.isAccessibilitySize {
        agentChip
        HStack(spacing: 8) {
          folderChip
          Spacer(minLength: 0)
          startButton
        }
      } else {
        HStack(spacing: 6) {
          agentChip.layoutPriority(1)  // an e-mail cut in the middle says little
          folderChip.frame(minWidth: 130, alignment: .leading)
          Spacer(minLength: 0)
          startButton.layoutPriority(2)
        }
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .dynamicTypeSize(...DynamicTypeSize.accessibility2)  // the message keeps room to be read
  }

  private var agentChip: some View {
    let out = account.map { $0.isSignedOut || $0.problem == "expired" } == true
    return NewChatChip(
      icon: .agent(kind), title: agentName,
      detail: out ? (account?.signsInInChat == true ? "Not set up" : "Not signed in") : account?.who,
      warning: out, picks: picksAgent
    ) { picking = .agent }
    .disabled(busy || !picksAgent)
    .accessibilityLabel("Agent")
    .accessibilityValue([agentName, out ? "Not signed in" : account?.who].compactMap { $0 }.joined(separator: ", "))
    .accessibilityIdentifier("new-chat-agent")
  }

  /// General has one folder to run in, so there is nothing to pick.
  @ViewBuilder private var folderChip: some View {
    if let project {
      let label = FolderLabel(folder, project: project, space: space)
      NewChatChip(icon: .symbol(label.symbol), title: label.short, detail: label.chip, picks: true) { picking = .folder }
        .disabled(busy)
        .accessibilityLabel("Runs in")
        .accessibilityValue([label.short, label.chip].joined(separator: ", "))
        .accessibilityIdentifier("new-chat-folder")
    }
  }

  private var startButton: some View {
    Button { Task { await create() } } label: {
      Group {
        if busy {
          ProgressView().tint(.white)
        } else {
          Image(systemName: "arrow.up").font(.system(size: 18, weight: .bold))
        }
      }
      .foregroundStyle(canStart || busy ? Color.white : Color(.tertiaryLabel))
      .frame(width: 46, height: 46)
      .background(canStart || busy ? AnyShapeStyle(Theme.accent) : AnyShapeStyle(Color(.tertiarySystemFill)), in: .circle)
      .contentShape(.circle)
    }
    .buttonStyle(.plain)
    .disabled(!canStart)
    .keyboardShortcut(.return, modifiers: .command)
    .accessibilityLabel(busy ? "Starting" : "Start")
    .accessibilityHint("Starts the chat in \(project?.title ?? space?.title ?? "the Space").")
    // from Start, as the system's own confirmations come from the button that asked
    .trustDialog($untrusted, agentKind: kind) { e in Task { await trustAndStart(e) } }
  }

  /// Why Start is off or will not work, and what to do.
  private var hint: String? {
    guard let space else { return nil }
    let computer = model.machineInfo(for: space.id)?.name ?? model.machineName(for: space.id)
    if !online { return "\(computer) is offline. Open Real on it to start this chat." }
    if account?.problem == "not_installed" { return "\(agentName) isn’t installed on \(computer)." }
    if account?.isSignedOut == true || account?.problem == "expired" {
      return account?.signsInInChat == true
        ? "\(agentName) isn’t set up yet. Start the chat, then type \(AgentKind.signInCommand(kind)) in it."
        : "\(agentName) isn’t signed in. Sign in on \(computer): open Real, then Accounts…"
    }
    return nil
  }

  // MARK: what is picked

  private func open() {
    guard spaceId == nil else { return }
    let first = start.spaceId.flatMap { id in spaces.first { $0.id == id } } ?? spaces.first { $0.id == model.lastSpace } ?? spaces.first
    (prompt, name, naming) = (start.prompt, start.name, !start.name.isEmpty)
    place(first?.id, start.projectId)
    if start.momentId == nil { focus = .prompt }  // an idea's message is there to read first
  }

  /// Another Space or project: the folder and agent usual there.
  private func place(_ space: String?, _ project: String?) {
    let moved = space != spaceId
    (spaceId, projectId) = (space, project)
    if self.project == nil { projectId = nil }
    folder = defaultFolder
    error = nil
    guard moved else { return }
    accountId = nil
    let d = UserDefaults.standard
    agentKind = d.string(forKey: "newChatAgent.\(space ?? "")") ?? d.string(forKey: "newChatAgent") ?? "claude"
  }

  private var folderKey: String { "newChatRunIn.\(spaceId ?? "")/\(projectId ?? "")" }
  private var defaultFolder: RunFolder {
    .initial(project, remembered: UserDefaults.standard.string(forKey: folderKey), runsIn: model.live.filter { $0.spaceId == spaceId }.map(\.runsIn))
  }

  private func choose(_ kind: String, _ account: Space.Account?) {
    error = nil
    agentKind = kind
    // the Space's own needs no id: the Mac takes it by itself
    accountId = account?.id == space?.accounts?[kind]?.id ? nil : account?.id
  }

  /// The lists as the Mac has them now: worktrees come and go, logins change.
  private func load() async {
    known = []
    guard let spaceId else { return }
    known = await model.accounts(for: spaceId)
    await model.reloadSpaces(for: spaceId)
  }

  private func close() { if written { discarding = true } else { dismiss() } }

  // MARK: start

  /// `trusted`: again after Trust and Start, so a second refusal shows as it is.
  private func create(trusted: Bool = false) async {
    guard trusted || canStart, let spaceId else { return }
    busy = true
    error = nil
    // an empty chat sends nothing; a message, a note or a name does
    if !trimmedPrompt.isEmpty || !trimmedName.isEmpty || start.note != nil, !(await model.maySend()) { return busy = false }
    var body: [String: Any] = ["spaceId": spaceId, "agentKind": kind]
    body.merge(folder.body(in: project)) { _, new in new }
    if let project { body["projectId"] = project.id }
    if let accountId, account?.id == accountId { body["account"] = accountId }
    var first = trimmedPrompt
    if let note = start.note {
      do {
        first = [try await noteWord(note), first].filter { !$0.isEmpty }.joined(separator: " ")
      } catch {
        self.error = "Couldn’t get the note from the Mac. \(error.localizedDescription)"
        busy = false
        return
      }
    }
    if !first.isEmpty { body["prompt"] = first }
    if !trimmedName.isEmpty { body["name"] = trimmedName }
    let copy = folder.checkout(in: project)?.name
    do {
      let id = try await model.createChat(body)
      if project != nil, let folder = folder.remembered { UserDefaults.standard.set(folder, forKey: folderKey) }
      UserDefaults.standard.set(kind, forKey: "newChatAgent.\(spaceId)")
      if let note = start.note { await model.journal.handoff(note, to: id, api: model.api) }
      if let moment = start.momentId { model.ideaStarted(moment, chat: id) }
      dismiss()
      model.opening = id
      return
    } catch let e as APIError where e.isUntrusted && !trusted {
      untrusted = e
    } catch let e as APIError where e.code == "bad_checkout" {
      // removed on the Mac since the list came: never another folder without a word
      await model.reloadSpaces(for: spaceId)
      folder = defaultFolder
      self.error = "\(copy ?? "That worktree") isn’t there any more. Start again to run in \(FolderLabel(folder, project: project, space: space).short)."
    } catch {
      self.error = error.localizedDescription
    }
    busy = false
  }

  /// Trust and Start: the folder trusted on the machine of this Space, then Start once more.
  private func trustAndStart(_ refusal: APIError) async {
    busy = true
    error = nil
    do {
      try await model.trustFolder(refusal, agentKind: kind, account: accountId, for: spaceId)
    } catch {
      self.error = error.localizedDescription
      busy = false
      return
    }
    await create(trusted: true)
  }
}

extension NewChatSheet {
  /// The note as a chat names it: `@~/…/note.md` for Claude Code, its path for Codex.
  fileprivate func noteWord(_ note: Note) async throws -> String {
    let codex = AgentKind.typesPaths(kind)
    if model.isDemo {
      let path = "/Users/dev/.config/orbit/journal/\(note.id)/note.md"
      return MessageAttachments.noteWord(chatPath: "~/.config/orbit/journal/\(note.id)/note.md", path: path, codex: codex)
    }
    guard let api = model.api else { throw URLError(.notConnectedToInternet) }
    let file = try await api.noteForChat(note.id)
    return MessageAttachments.noteWord(chatPath: file.chatPath, path: file.path, codex: codex)
  }
}

/// The compose button of the Spaces screens: a new chat in this Space (and project).
struct NewChatButton: View {
  @Environment(AppModel.self) private var model
  var spaceId: String?
  var projectId: String?

  var body: some View {
    Button("New chat", systemImage: "square.and.pencil") {
      model.newChat = .init(spaceId: spaceId, projectId: projectId)
    }
    .disabled(!model.isReady || model.spaces.allSatisfy(\.isOther))
  }
}

// MARK: parts

/// The title: the project over its Space (and computer, with several). A tap picks another.
private struct PlaceTitle: View {
  @Environment(AppModel.self) private var model
  let space: Space?
  let project: Project?
  let pick: () -> Void

  var body: some View {
    let under = [space?.title, model.machineInfo(for: space?.id)?.name].compactMap { $0 }.joined(separator: " · ")
    Button(action: pick) {
      HStack(spacing: 8) {
        VStack(spacing: 1) {
          Text(project?.title ?? "General").font(.headline).lineLimit(1).truncationMode(.middle)
          HStack(spacing: 5) {
            Circle().fill(model.accent(space?.id)).frame(width: 7, height: 7)
            Text(under).font(.caption).foregroundStyle(.secondary).lineLimit(1)
          }
        }
        Image(systemName: "chevron.down").font(.caption.weight(.bold)).foregroundStyle(.secondary)
      }
      .padding(.horizontal, 14)
      .frame(minHeight: 44)
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .glassEffect(.regular.interactive(), in: .capsule)
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)  // as the system's own bar titles; the list it opens grows
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("New chat in")
    .accessibilityValue("\(project?.title ?? "General"), \(under)")
    .accessibilityHint("Picks another Space or project.")
    .accessibilityAddTraits(.isButton)
    .accessibilityIdentifier("new-chat-place")
  }
}

/// A value over the keyboard: what it is now, and a line that says more. A tap opens its list.
private struct NewChatChip: View {
  enum Icon { case agent(String), symbol(String) }
  @Environment(\.dynamicTypeSize) private var typeSize
  let icon: Icon
  let title: String
  var detail: String?
  var warning = false
  let picks: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 6) {
        Group {
          switch icon {
          case .agent(let kind): AgentMark(kind: kind)
          case .symbol(let name): Image(systemName: name).font(.subheadline)
          }
        }
        .foregroundStyle(.secondary)
        .frame(width: 17)
        VStack(alignment: .leading, spacing: 1) {
          Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
          if let detail {
            Text(detail).font(.caption).foregroundStyle(warning ? AnyShapeStyle(Theme.needs) : AnyShapeStyle(.secondary))
          }
        }
        .lineLimit(1)
        .truncationMode(.middle)
      }
      .padding(.leading, 10)
      .padding(.trailing, 12)
      .padding(.vertical, 6)
      .frame(minHeight: 46)
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .glassEffect(picks ? .regular.interactive() : .regular, in: .capsule)
    .accessibilityElement(children: .ignore)
    .accessibilityAddTraits(.isButton)
  }
}

/// What is in the way of Start, over the chips.
private struct NewChatNotice: View {
  let text: String
  let color: Color

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Image(systemName: "exclamationmark.circle.fill").foregroundStyle(color)
      Text(text).foregroundStyle(.primary)
    }
    .font(.subheadline)
    .padding(.horizontal, 4)
    .frame(maxWidth: .infinity, alignment: .leading)
    .fixedSize(horizontal: false, vertical: true)
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("new-chat-notice")
  }
}

/// Add to Chat… in a new chat: the note that goes into the first message, as its file.
private struct NoteLine: View {
  let note: Note

  var body: some View {
    VStack(spacing: 0) {
      Label {
        Text(note.title?.isEmpty == false ? note.title! : (note.text ?? "").split(separator: "\n").first.map(String.init) ?? "Note")
          .lineLimit(1)
      } icon: {
        Image(systemName: "book.pages")
      }
      .font(.subheadline.weight(.medium))
      .foregroundStyle(.secondary)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      Divider()
    }
    .padding(.horizontal, 20)
    .accessibilityElement(children: .combine)
    .accessibilityHint("Goes with the message.")
  }
}

/// What SwiftUI does not tell a sheet's page. `ask`: a swipe down on a sheet that may not close, which
/// `interactiveDismissDisabled` blocks without a word where the system's way is to ask (the sheet's own delegate keeps
/// everything else). `shown`: the page is on screen, its transition over.
private struct PageEvents: UIViewControllerRepresentable {
  let asks: Bool
  let ask: () -> Void
  let shown: () -> Void

  func makeUIViewController(context: Context) -> Probe { Probe() }
  func updateUIViewController(_ c: Probe, context: Context) { (c.asker.asks, c.asker.ask, c.shown) = (asks, ask, shown) }

  final class Probe: UIViewController {
    let asker = Asker()
    var shown: () -> Void = {}
    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      shown()
      var top: UIViewController = self
      while let p = top.parent { top = p }
      guard let sheet = top.presentationController, sheet.delegate !== asker else { return }
      asker.owner = sheet.delegate
      sheet.delegate = asker
    }
  }

  final class Asker: NSObject, UIAdaptivePresentationControllerDelegate {
    var asks = false
    var ask: () -> Void = {}
    weak var owner: UIAdaptivePresentationControllerDelegate?

    func presentationControllerDidAttemptToDismiss(_ c: UIPresentationController) { if asks { ask() } }
    override func responds(to s: Selector!) -> Bool { super.responds(to: s) || owner?.responds(to: s) == true }
    override func forwardingTarget(for s: Selector!) -> Any? { owner?.responds(to: s) == true ? owner : super.forwardingTarget(for: s) }
  }
}
