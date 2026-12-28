import RealKit
import SwiftUI

/// New chat: a page for the first message. Where it goes is the title (Space and project, as "To:" in Mail); over the
/// keyboard stand the agent with its account, the folder it runs in, and Start. Each opens its own list
/// (NewChatPickers.swift), and each starts at what this project most likely needs, so opening it from a project, writing
/// and Start is all there is to do. Start runs it on the Mac and opens it here. Closed before that, it stays as a draft.
struct NewChatSheet: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.scenePhase) private var scenePhase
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
  /// What a new chat may do there without asking; nil until it comes, or from a Mac without the choice.
  @State private var allowed: ChatPermissions?
  /// Picked for this chat; nil: the computer's default.
  @State private var permissions: String?
  /// The computer that keeps this page's draft.
  @State private var keptAt: String?
  /// Started or left for good: nothing more is kept.
  @State private var finished = false
  @State private var busy = false
  @State private var error: String?
  /// Start was refused: the agent hasn't trusted the folder yet (asked as Trust and Start).
  @State private var untrusted: APIError?
  @State private var picking: Pick?
  /// A list was opened: the keyboard comes back when it closes.
  @State private var picked = false
  /// Start on an agent that signs in inside its chat: asks to open it for that.
  @State private var signingIn = false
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
  private var account: Space.Account? { space?.account(of: kind, picked: accountId, known: known) }
  /// Its id for the Mac; nil: the Space's own, which the Mac takes by itself.
  private var otherAccount: String? { account?.id == space?.accounts?[kind]?.id ? nil : account?.id }
  /// Several agents or accounts: there is something to pick.
  private var picksAgent: Bool { (space?.agentKinds.count ?? 1) > 1 || accounts.count > 1 }
  private var trimmedPrompt: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var online: Bool { model.isReachable(spaceId) }
  /// Signed out on the computer: the chat could not answer, and the Mac would refuse it.
  private var signedOut: Bool { account?.isOut == true && account?.signsInInChat == false }
  private var canStart: Bool { space != nil && !busy && online && !signedOut && account?.problem != "not_installed" }
  /// Something was written here: it is kept.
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
        PageEvents {
          // back from a list: only once it is gone, else the bar stays behind the keyboard that comes up
          if picked { (picked, focus) = (false, .prompt) }
        }
      )
      .onChange(of: picking) { _, now in if now != nil { (picked, focus) = (true, nil) } }
      .navigationTitle("New Chat")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close", systemImage: "xmark", role: .cancel) { dismiss() }
            .disabled(busy)
            .accessibilityHint(written ? "Keeps the draft." : "")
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
            if let choice = allowed?.choice(kind) { permissionsMenu(choice) }
            if written {
              Divider()
              Button("Discard Draft", systemImage: "trash", role: .destructive, action: discard)
            }
          }
          .disabled(busy)
          .accessibilityIdentifier("new-chat-more")
        }
      }
      // in this sheet, not a second one over it (HIG: one sheet at a time)
      .navigationDestination(item: $picking) { pick in
        switch pick {
        case .place:
          PlacePicker(spaceId: spaceId, projectId: projectId) { move($0, $1) }
        case .agent:
          if let space { AgentPicker(space: space, known: known, kind: kind, account: account) { choose($0, $1) } }
        case .folder:
          if let space, let project {
            FolderPicker(space: space, project: project, agentKind: kind, folder: folder) { folder = $0 }
          }
        }
      }
    }
    .interactiveDismissDisabled(busy)
    .onAppear(perform: open)
    .onChange(of: form) { _, _ in keep() }
    .task(id: spaceId) { await load() }
    // Start turns on by itself once someone signs in on the computer
    .task(id: signedOut && scenePhase == .active) {
      while signedOut && scenePhase == .active, (try? await Task.sleep(for: .seconds(5))) != nil { await reload() }
    }
    // a worktree removed on the Mac while this is open
    .onChange(of: project?.checkouts) { _, _ in if !folder.isOffered(in: project) { folderGone() } }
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
            if !typeSize.isAccessibilitySize { Text("Or start without a message and write in the chat.").font(.subheadline) }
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
      if let permissions, permissions != allowed?.choice(kind)?.mode {
        Label("\(ChatPermissions.title(permissions)) for this chat", systemImage: "hand.raised")
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .padding(.horizontal, 4)
          .accessibilityIdentifier("new-chat-permissions")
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
          folderChip.frame(minWidth: 122, alignment: .leading)  // "Main copy" whole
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
    let out = account?.isOut == true
    return NewChatChip(
      icon: .agent(kind), title: agentName,
      detail: out ? (account?.signsInInChat == true ? "Not set up" : "Not signed in") : account?.who,
      warning: out, picks: picksAgent
    ) { picking = .agent }
    .disabled(busy)
    .allowsHitTesting(picksAgent)  // the only one: said, not dimmed
    .accessibilityLabel("Agent")
    .accessibilityValue([agentName, out ? "Not signed in" : account?.who].compactMap { $0 }.joined(separator: ", "))
    .accessibilityIdentifier("new-chat-agent")
  }

  /// General has one folder to run in, so there is nothing to pick.
  @ViewBuilder private var folderChip: some View {
    if let project {
      let label = FolderLabel(folder, project: project, space: space)
      NewChatChip(icon: .symbol(label.symbol), title: label.title, detail: typeSize.isAccessibilitySize ? nil : label.chip, picks: true) { picking = .folder }
        .disabled(busy)
        .accessibilityLabel("Runs in")
        .accessibilityValue([label.title, label.chip].joined(separator: ", "))
        .accessibilityIdentifier("new-chat-folder")
    }
  }

  private var startButton: some View {
    Button {
      if account?.isOut == true { signingIn = true } else { Task { await create() } }
    } label: {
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
    .confirmationDialog("\(agentName) isn’t set up", isPresented: $signingIn, titleVisibility: .visible) {
      Button("Open Chat to Sign In") { Task { await create(toSignIn: true) } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("Its chat opens empty. Type \(AgentKind.signInCommand(kind)) there to sign in.\(written ? " Your message isn’t sent, it stays here as a draft." : "")")
    }
  }

  private var computer: String { model.machineInfo(for: spaceId)?.name ?? model.machineName(for: spaceId) }

  /// Why Start is off or will not work, and what to do.
  private var hint: String? {
    guard space != nil else { return nil }
    if !online { return "\(computer) is offline. Open Real on it to start this chat." }
    if account?.problem == "not_installed" { return "\(agentName) isn’t installed on \(computer)." }
    guard account?.isOut == true else { return nil }
    if account?.signsInInChat == true { return "\(agentName) isn’t set up, so it can’t answer yet. Start opens a chat to sign in." }
    let other = accounts.contains { !$0.isOut } ? ", or pick another account" : ""
    return "\(agentName) isn’t signed in, so it can’t answer. On \(computer), open Real, then Accounts…, and sign in\(other)."
  }

  /// Ask, Auto or Full Access, for this chat; the computer's default is ticked until then.
  private func permissionsMenu(_ choice: ChatPermissions.ForAgent) -> some View {
    let now = permissions ?? choice.mode
    let usual = "As set in \(agentName)"
    return Menu {
      if choice.mode == nil {
        Toggle(usual, isOn: Binding(get: { now == nil }, set: { _ in permissions = nil }))
      }
      ForEach(choice.modes, id: \.self) { mode in
        Toggle(isOn: Binding(get: { now == mode }, set: { _ in permissions = mode == choice.mode ? nil : mode })) {
          Text(ChatPermissions.title(mode))
          Text(ChatPermissions.hint(mode))
        }
      }
    } label: {
      Label {
        Text("Permissions")
        Text(now.map(ChatPermissions.title) ?? usual)
      } icon: {
        Image(systemName: "hand.raised")
      }
    }
  }

  // MARK: what is picked

  private func open() {
    guard spaceId == nil else { return }
    let first = start.spaceId.flatMap { id in spaces.first { $0.id == id } } ?? spaces.first { $0.id == model.lastSpace } ?? spaces.first
    (prompt, name, naming) = (start.prompt, start.name, !start.name.isEmpty)
    place(first?.id, start.projectId)
    // from the home: the draft written last, at its own computer
    let computers = start.spaceId == nil && start.about == nil ? Set(spaces.map { model.computer(of: $0.id).id }) : []
    let at = model.drafts.latest(of: Array(computers)) ?? model.computer(of: spaceId).id
    if let draft = model.drafts[at, about: start.about] { restore(draft, at: at) }
    if start.momentId == nil { focus = .prompt }  // an idea's message is there to read first
  }

  /// The draft kept at a computer: its words, and what was picked as far as it fits the place. A project's own + keeps
  /// its place; so does another Space than the draft's.
  private func restore(_ draft: NewChatDraft, at computer: String, moved: Bool = false) {
    keptAt = computer
    (prompt, name, naming) = (draft.prompt, draft.name, !draft.name.isEmpty)
    guard let home = spaces.first(where: { sp in
      let c = model.computer(of: sp.id)
      return c.id == computer && MachineId.strip(sp.id, c.suffix) == draft.spaceId
    }) else { return }
    if !moved, !start.exact, start.spaceId == nil || start.spaceId == home.id,
      draft.projectId == nil || home.projects?.contains(where: { $0.id == draft.projectId }) == true
    {
      place(home.id, draft.projectId)
    }
    guard spaceId == home.id else { return }
    (agentKind, accountId, permissions) = (draft.agentKind, draft.accountId, draft.permissions)
    guard projectId == draft.projectId else { return }
    folder = RunFolder(saved: draft.folder)
    if !folder.isOffered(in: project) { folderGone() }
  }

  /// Another place from the list. Words written here go along; with none, that computer's own draft comes back.
  private func move(_ space: String?, _ project: String?) {
    place(space, project)
    let at = model.computer(of: space).id
    if !written, start.about == nil, at != keptAt, let draft = model.drafts[at] { restore(draft, at: at, moved: true) }
  }

  /// The page as a draft; nil while nothing is written.
  private var form: NewChatDraft? {
    guard written, let spaceId else { return nil }
    return NewChatDraft(
      spaceId: MachineId.strip(spaceId, model.computer(of: spaceId).suffix), projectId: projectId, prompt: prompt, name: name,
      agentKind: agentKind, accountId: accountId, folder: folder.saved, permissions: permissions)
  }

  /// Kept at every change, so closing, a swipe or the app being closed loses nothing.
  private func keep() {
    guard !finished else { return }
    let at = form == nil ? nil : model.computer(of: spaceId).id
    if let keptAt, keptAt != at { model.drafts[keptAt, about: start.about] = nil }
    if let at { model.drafts[at, about: start.about] = form }
    keptAt = at
  }

  /// Discard Draft: the page as it opens without one, in the same place.
  private func discard() {
    withAnimation(.snappy) { (prompt, name, naming) = (start.prompt, start.name, !start.name.isEmpty) }
    usual()
    folder = defaultFolder
    error = nil
    focus = .prompt
  }

  /// Another Space or project: the folder and agent usual there.
  private func place(_ space: String?, _ project: String?) {
    let moved = space != spaceId
    (spaceId, projectId) = (space, project)
    if self.project == nil { projectId = nil }
    folder = defaultFolder
    error = nil
    if moved { usual() }
  }

  /// The agent used last in the Space, on the Space's account, with the computer's permissions.
  private func usual() {
    (accountId, permissions) = (nil, nil)
    let d = UserDefaults.standard
    agentKind = d.string(forKey: "newChatAgent.\(spaceId ?? "")") ?? d.string(forKey: "newChatAgent") ?? "claude"
  }

  private var folderKey: String { "newChatRunIn.\(spaceId ?? "")/\(projectId ?? "")" }
  private var defaultFolder: RunFolder {
    .initial(project, remembered: UserDefaults.standard.string(forKey: folderKey), runsIn: model.live.filter { $0.spaceId == spaceId }.map(\.runsIn))
  }

  /// The picked copy is not on the Mac any more: the usual folder instead, and never without a word.
  private func folderGone() {
    let gone = if case .worktree(let path) = folder { (path as NSString).lastPathComponent } else { "That folder" }
    folder = defaultFolder
    error = "\(gone) isn’t there any more. Start runs it in \(FolderLabel(folder, project: project, space: space).short)."
  }

  private func choose(_ kind: String, _ account: Space.Account?) {
    error = nil
    if kind != self.kind { permissions = nil }  // each agent has its own
    agentKind = kind
    // the Space's own needs no id: the Mac takes it by itself
    accountId = account?.id == space?.accounts?[kind]?.id ? nil : account?.id
  }

  /// The lists as the Mac has them now: worktrees come and go, logins change.
  private func load() async {
    (known, allowed) = ([], nil)
    guard let spaceId else { return }
    async let may = model.permissions(for: spaceId)
    await reload()
    allowed = await may
  }

  private func reload() async {
    guard let spaceId else { return }
    let list = await model.accounts(for: spaceId)
    guard spaceId == self.spaceId else { return }
    if !list.isEmpty { known = list }
    await model.reloadSpaces(for: spaceId)
  }

  // MARK: start

  /// `trusted`: again after Trust and Start, so a second refusal shows as it is. `toSignIn`: an empty chat to sign the
  /// agent in; what is written stays a draft.
  private func create(trusted: Bool = false, toSignIn: Bool = false) async {
    guard trusted || canStart, let spaceId else { return }
    busy = true
    error = nil
    // an empty chat sends nothing; a message, a note or a name does
    if !toSignIn, !trimmedPrompt.isEmpty || !trimmedName.isEmpty || start.note != nil, !(await model.maySend()) { return busy = false }
    var body: [String: Any] = ["spaceId": spaceId, "agentKind": kind]
    body.merge(folder.body(in: project)) { _, new in new }
    if let project { body["projectId"] = project.id }
    if let otherAccount { body["account"] = otherAccount }
    if let permissions { body["permissions"] = permissions }
    var first = toSignIn ? "" : trimmedPrompt
    if let note = start.note, !toSignIn {
      do {
        first = [try await noteWord(note), first].filter { !$0.isEmpty }.joined(separator: " ")
      } catch {
        self.error = "Couldn’t get the note from the Mac. \(error.localizedDescription)"
        busy = false
        return
      }
    }
    if !first.isEmpty { body["prompt"] = first }
    if !trimmedName.isEmpty, !toSignIn { body["name"] = trimmedName }
    do {
      let id = try await model.createChat(body)
      finished = true
      if !toSignIn {
        if project != nil, let folder = folder.remembered { UserDefaults.standard.set(folder, forKey: folderKey) }
        UserDefaults.standard.set(kind, forKey: "newChatAgent.\(spaceId)")
        if let keptAt { model.drafts[keptAt, about: start.about] = nil }
        if let note = start.note { await model.journal.handoff(note, to: id, api: model.api) }
        if let moment = start.momentId { model.ideaStarted(moment, chat: id) }
      }
      dismiss()
      model.opening = id
      return
    } catch let e as APIError where e.isUntrusted && !trusted {
      untrusted = e
    } catch let e as APIError where e.code == "bad_checkout" {
      // removed on the Mac since the list came
      let tried = folder
      await model.reloadSpaces(for: spaceId)
      if folder == tried { folderGone() }  // else the list that came has said it
    } catch let e as APIError where e.code == "not_signed_in" {
      // it expired since the list came; the Mac made no chat
      await reload()
      if account?.isOut != true { self.error = "\(agentName) isn’t signed in. Sign in on \(computer): open Real, then Accounts…" }
    } catch let e as APIError where e.code == "permissions_not_accepted" {
      self.error = "Claude Code has a warning about Full Access to accept once. Start a chat with Full Access in Real on \(computer), or pick Auto here: ••• → Permissions."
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
      try await model.trustFolder(refusal, agentKind: kind, account: otherAccount, for: spaceId)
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
  /// On a project's own page.
  var exact = false

  var body: some View {
    Button("New chat", systemImage: "square.and.pencil") {
      model.newChat = .init(spaceId: spaceId, projectId: projectId, exact: exact)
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
        if !typeSize.isAccessibilitySize {
          Group {
            switch icon {
            case .agent(let kind): AgentMark(kind: kind)
            case .symbol(let name): Image(systemName: name).font(.subheadline)
            }
          }
          .foregroundStyle(.secondary)
          .frame(width: 17)
        }
        VStack(alignment: .leading, spacing: 1) {
          Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
          if let detail {
            Text(detail).font(.caption).foregroundStyle(warning ? AnyShapeStyle(Theme.needsText) : AnyShapeStyle(.secondary))
          }
        }
        .lineLimit(1)
        .truncationMode(.middle)
      }
      .padding(.leading, typeSize.isAccessibilitySize ? 16 : 10)
      .padding(.trailing, typeSize.isAccessibilitySize ? 16 : 12)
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

/// What SwiftUI does not tell a page: `shown`, on screen with its transition over.
private struct PageEvents: UIViewControllerRepresentable {
  let shown: () -> Void

  func makeUIViewController(context: Context) -> Probe { Probe() }
  func updateUIViewController(_ c: Probe, context: Context) { c.shown = shown }

  final class Probe: UIViewController {
    var shown: () -> Void = {}
    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      shown()
    }
  }
}
