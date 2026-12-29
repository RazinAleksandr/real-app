import PhotosUI
import RealKit
import SwiftUI

/// How a chat shows: its transcript, or its terminal as on the Mac (the default, as Real on the Mac opens chats).
enum ChatMode: String { case chat, terminal }

/// One chat, in two views: Terminal (the session's own screen, as on the Mac) and Chat (the transcript built from the
/// Mac's /messages, with one-tap answers for questions). The composer below types into the session either way, and
/// "/" lists the chat's commands and skills.
struct ChatView: View {
  @Environment(GettingStarted.self) private var tour
  let agentId: String
  @Environment(AppModel.self) private var model
  @Environment(\.colorScheme) private var scheme
  @Environment(\.openChat) private var openChat
  /// The switcher sheet (a tap on the title).
  @State private var switching = false
  @AppStorage("chatMode") private var mode: ChatMode = .terminal
  @State private var chat: ChatModel
  @State private var term: TerminalSession
  /// "Resume" was tapped: show the terminal, which wakes the chat on the Mac.
  @State private var resumed = false
  @State private var resuming = false
  /// Keep the original action while the user decides whether to update Codex or trust a folder.
  @State private var launchQuestion: APIError?
  @State private var retryAction: RetryAction?
  @State private var preparing = false
  @State private var commands: [SlashCommand]?
  /// "+" → Skills over a message already written: the whole list; a pick goes in front of the text.
  @State private var browsing = false
  @State private var loadingCommands = false
  @State private var draft = ""
  @State private var showNotes = false
  /// Branch…: the name asked for (optional), and the Mac's refusal if any.
  @State private var branching = false
  @State private var branchName = ""
  @State private var branchError: String?
  @State private var remember: ChatMessage?
  /// A file from a link in a message, read-only.
  @State private var viewing: FileLink?
  /// A message opened by Select Text.
  @State private var selecting: SelectableMessage?
  @State private var attached: [ChatAttachment] = []
  @State private var picked: [PhotosPickerItem] = []
  @State private var pickingPhotos = false
  @State private var pickingFiles = false
  @State private var sent = 0
  /// The transcript's place: back at the newest message after you send, or open the keyboard, as chat apps do.
  @State private var scroll = ScrollPosition(edge: .bottom)
  /// The screen's height between the title and the bottom edge: a moment's card leaves the chat its part of it.
  @State private var room: CGFloat = 700
  /// The message field has the keyboard. A plain state the Composer keeps in step with its own FocusState: a
  /// FocusState read across the bottom bar (a safe area bar is hosted on its own) stays false.
  @State private var focused = false

  init(agentId: String) {
    self.agentId = agentId
    _chat = State(initialValue: ChatModel(agentId: agentId))
    _term = State(initialValue: TerminalSession(agentId: agentId))
  }

  private var agent: Agent? { model.agent(agentId) }

  private enum RetryAction {
    case send(String, [ChatAttachment])
    case resume
    case branch
  }

  /// live: the Mac can show its terminal now · asleep: not running (Resume wakes it) · elsewhere: an interactive
  /// session in another terminal on the Mac, which Real can't show.
  private enum TermState { case live, asleep, elsewhere }

  private var termState: TermState {
    guard let agent else { return .asleep }
    if agent.attachable == true || resumed { return .live }
    return agent.status == "live_elsewhere" ? .elsewhere : .asleep
  }

  private var showsTerminal: Bool { mode == .terminal && termState == .live }
  /// A file a message names, read from this chat's machine.
  private func fileViewer(_ link: FileLink) -> FileViewer { FileViewer(link: link, chat: agentId) }
  /// The calls to this chat's machine, and whether it answers now.
  private var chatAPI: RealAPI? { model.api(for: agentId) }
  private var machineReady: Bool { model.isReady(for: agentId) }

  /// The terminal or the messages, between the bar with the views and the composer's.
  private var screen: some View {
    Group {
      if mode == .terminal { terminal } else { transcript }
    }
    .safeAreaBar(edge: .top, spacing: 0) {
      VStack(spacing: 0) {
        ConnectionBanner()
        HStack(spacing: 8) {
          Picker("View", selection: $mode.animation(.snappy)) {
            Text("Terminal").tag(ChatMode.terminal)
            Text("Chat").tag(ChatMode.chat)
          }
          .pickerStyle(.segmented)
          .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
          .frame(maxWidth: 260)
          if let next { NextChip(agent: next) { openChat(next.id) }.transition(.scale.combined(with: .opacity)) }
        }
        .animation(.snappy, value: next?.id)
        .padding(.horizontal, 16)
        .padding(.top, 2)
        .padding(.bottom, 8)
      }
    }
    // bars, not insets: the content under them fades into a solid edge instead of showing through (iOS 26)
    .safeAreaBar(edge: .bottom, spacing: 0) {
      // typing straight into the terminal: its own key bar is over the keyboard, the composer waits below
      if !(mode == .terminal && term.typing) { bottomBar }
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
  }

  var body: some View {
    screen
    // the title stays for Back's menu (touch and hold Back: the chats before); the bar shows it as the switcher's button
    .navigationTitle(agent?.title ?? "Chat")
    .navigationBarTitleDisplayMode(.inline)
    .toolbarTitleDisplayMode(.inline)
    .toolbar { toolbar }
    .launchDialog($launchQuestion, agentKind: agent?.agentKind) { e in Task { await prepareAndRetry(e) } }
    .alert("Branch Chat", isPresented: $branching) {
      TextField("Name (optional)", text: $branchName)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
      Button("Cancel", role: .cancel) {}
      Button("Branch") { Task { await branch() } }
    } message: {
      Text("A new chat with \(agent?.title ?? "this chat")’s conversation so far. This one goes on as it is.")
    }
    .alert("Could not branch", isPresented: Binding(get: { branchError != nil }, set: { if !$0 { branchError = nil } })) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(branchError ?? "")
    }
    .sheet(isPresented: $switching) {
      ChatSwitcher(current: agentId)
        .presentationDetents([.medium, .large])
    }
    .sheet(item: $viewing) { FileViewer(link: $0) }
    // Remember This: a new note in the chat's project keeping the message's words
    .sheet(item: $remember) { m in
      NoteEditor(compose: Compose(
        place: NotePlace(spaceId: agent?.spaceId == "other" ? nil : agent?.spaceId, projectId: agent?.projectId),
        source: Note.Source(agentId: agentId, messageId: m.id, role: m.role, quote: m.text ?? ""),
        chat: agent))
    }
    // Add to Chat: the note goes into this chat's message (the Notes sheet closes if a note opened from it was added)
    .task(id: model.pendingNotes[agentId]?.id) {
      if let n = model.pendingNotes.removeValue(forKey: agentId) {
        addNotes([n])
        showNotes = false
        focused = true
      }
    }
    .sheet(item: $viewing, content: fileViewer)
    .sheet(isPresented: $showNotes) {
      if let agent {
        NotesForChat(agent: agent) { notes in
          addNotes(notes)
          showNotes = false
          focused = true
        }
        .presentationDetents([.medium, .large])
      }
    }
    .toolbar(.hidden, for: .tabBar)
    .task { await chat.run(model) }
    .onAppear {
      tour.chats += 1
      tour.mark(.chat)
      model.open(agentId)
      // a moment's message typed in here and not sent yet
      if draft.isEmpty, let typed = model.proactive.typed[agentId] { draft = typed }
      if showsTerminal { term.start(chatAPI, fixture: model.isDemo) }
    }
    .onDisappear { tour.chats -= 1 }
    #if DEBUG
      .task {
        if Fixtures.switcher { switching = true }
        if Fixtures.branch { branching = true }
        if let text = Fixtures.openFile {
          try? await Task.sleep(for: .seconds(1))
          viewing = await model.fileLinks.links(agentId, paths: [text], bases: [])[text]
        }
      }
      // -RealDraft: once the composer takes text (a live chat: after its first page)
      .task(id: termOpen || chat.canSend) {
        if termOpen || chat.canSend, let d = Fixtures.draft, draft.isEmpty { (draft, focused) = (d, true) }
      }
      .task {
        guard attached.isEmpty else { return }
        attached = ["board-1.jpg", "board-2.jpg", "sketch.jpg"].prefix(Fixtures.chatPhotos)
          .compactMap { n in Fixtures.image(n).flatMap(UIImage.init(data:)).map { ChatAttachment(name: n, thumb: $0, path: n) } }
        if let f = Fixtures.chatFile { attached.append(ChatAttachment(name: f, thumb: nil, path: f)) }
        addNotes(model.journal.notes.filter { Fixtures.chatNotes.contains($0.id) })
      }
      // the app preview (ios/AppStore/preview.mjs): a tap on the open question's option, or the draft sent
      .task {
        guard let after = Fixtures.autoAfter else { return }
        try? await Task.sleep(for: .seconds(after))
        if Fixtures.autoAnswer > 0, let m = chat.items.reversed().compactMap({ i -> ChatMessage? in
          if case .question(let m, false) = i { return m } else { return nil }
        }).first {
          sent += 1
          withAnimation(.snappy) { Task { await chat.pick(m, option: Fixtures.autoAnswer - 1, api: chatAPI) } }
        } else if !draft.isEmpty || !attached.isEmpty {
          send()
        }
      }
    #endif
    .onChange(of: showsTerminal) { _, on in
      if on { term.start(chatAPI, fixture: model.isDemo) }
    }
    .onChange(of: mode, initial: true) { _, m in chat.watching = m == .chat }
    .onChange(of: machineReady) { _, ready in if ready { term.reconnect(chatAPI) } }
    .onChange(of: draft) { _, d in draftChanged(d) }
    .onDisappear {
      term.stop()
      if model.proactive.typed[agentId] != nil { model.proactive.typed[agentId] = draft.isEmpty ? nil : draft }
    }
    .sensoryFeedback(.impact(weight: .light), trigger: sent)
  }

  // MARK: terminal

  @ViewBuilder private var terminal: some View {
    switch termState {
    case .live:
      TerminalPane(session: term)
        .padding(.leading, 6)
        .background(TermTheme.background(dark: scheme == .dark))
        .overlay {
          if term.phase == .connecting || (term.phase == .open && !term.hasOutput && !model.isDemo) {
            ProgressView().tint(.secondary)
          }
        }
        .accessibilityIdentifier("terminal")
        .overlay(alignment: .bottom) {
          VStack(spacing: 0) {
            if case .closed(let code) = term.phase {
              HStack(spacing: 12) {
                Text(code == 1000 ? "The session detached" : "Disconnected")
                  .font(.footnote.weight(.medium))
                // Ask through Resume when the terminal needs folder trust (4409) or a Codex update (4400).
                Button("Reconnect") { if code == 4409 || code == 4400 { Task { await resume() } } else { term.reconnect(chatAPI) } }
                  .font(.footnote.weight(.semibold))
                  .disabled(!machineReady || resuming || preparing)
              }
              .padding(.horizontal, 16)
              .padding(.vertical, 10)
              .glassEffect(.regular, in: .capsule)
              .padding(.bottom, 10)
              .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            // over the terminal, not in the bar: the session on the Mac has this view's size, and a card that comes,
            // folds or goes must not resize it
            moment.padding(.bottom, 6)
          }
        }
    case .asleep:
      ContentUnavailableView {
        Label("Not running", systemImage: "moon.zzz")
      } description: {
        Text("Its terminal shows while it runs. Resume it to wake it on \(model.machineName(for: agentId)).")
      } actions: {
        Button {
          Task { await resume() }
        } label: {
          if resuming || preparing { ProgressView() } else { Text("Resume") }
        }
        .buttonStyle(.glassProminent)
        .disabled(!machineReady || resuming || preparing)
      }
    case .elsewhere:
      ContentUnavailableView {
        Label("In another terminal", systemImage: "macwindow")
      } description: {
        Text("This chat runs in a terminal on \(model.machineName(for: agentId)) that Real can’t show here.")
      } actions: {
        Button("Show Chat") { withAnimation(.snappy) { mode = .chat } }
          .buttonStyle(.glass)
      }
    }
  }

  // MARK: transcript

  /// A branch's line: before the first item newer than `branchedAt` (its messages up to then are its first chat's);
  /// "end" when none is newer yet; nil when it is no branch, or all are newer and older ones are still to load.
  private var branchCut: String? {
    guard let a = agent, a.branchOf != nil, chat.loaded else { return nil }
    let items = chat.items
    let i = items.firstIndex { item in
      guard let at = a.branchedAt, let ts = item.ts else { return true }
      return ts > at
    }
    guard let i else { return "end" }
    return i == 0 && chat.hasMore ? nil : items[i].id
  }

  @ViewBuilder private var branchMark: some View {
    if let a = agent {
      let from = model.branchSource(a)
      BranchMark(text: model.branchedFrom(a), open: from.map { f in { openChat(f.id) } })
    }
  }

  /// A message: yours in a bubble, the agent's as text; a long press opens its menu.
  @ViewBuilder private func message(_ m: ChatMessage) -> some View {
    let text = m.text ?? ""
    if m.role == "user" {
      UserBubble(text: text)
        .modifier(MessageMenu(text: text, bubble: true, selecting: $selecting, remember: rememberAction(m)))
    } else {
      AgentText(text: text, agentId: agentId, typed: chat.fresh.contains(m.id)) {
        chat.revealed(m.id)
      } onFile: {
        viewing = $0
      }
      .modifier(MessageMenu(text: text, bubble: false, selecting: $selecting, remember: rememberAction(m)))
    }
  }

  private func rememberAction(_ m: ChatMessage) -> (() -> Void)? {
    model.journalActions ? { remember = m } : nil
  }

  /// The chat works: the dots, and what it does now next to them (the Mac's line for it: "Running npm test").
  private var working: some View {
    HStack(spacing: 10) {
      TypingDots()
      if let live = chat.live {
        Text(live)
          .font(.footnote)
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .contentTransition(.opacity)
      }
    }
    .animation(.snappy, value: chat.live)
    .transition(.opacity)
  }

  private var transcript: some View {
    ScrollView {
      // A plain stack: a lazy one, anchored at the bottom, guessed the heights of rows not yet drawn and could open a
      // long chat scrolled past its end, the whole screen empty. A page is 60 messages, so drawing them all is cheap.
      VStack(alignment: .leading, spacing: 18) {
        if chat.hasMore {
          Button("Earlier messages") { Task { await chat.loadOlder(chatAPI) } }
            .buttonStyle(.glass)
            .frame(maxWidth: .infinity)
        }
        ForEach(chat.items) { item in
          if item.id == branchCut { branchMark }
          switch item {
          case .message(let m):
            message(m)
          case .steps(let list):
            StepsRow(steps: list)
          case .question(let m, let answered):
            QuestionCard(
              message: m, answered: answered, chosen: chat.chosen[m.id], enabled: chat.keysAllowed
            ) { n in
              model.sending {
                sent += 1
                Task { await chat.pick(m, option: n, api: chatAPI) }
              }
            }
          }
        }
        if branchCut == "end" { branchMark }
        ForEach(chat.pending) { p in UserBubble(text: p.text, pending: true) }
        if agent?.status == "working" || chat.live != nil { working }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 12)
      .animation(.snappy, value: chat.messages.count)
    }
    .defaultScrollAnchor(.bottom)
    .sheet(item: $selecting) { SelectTextSheet(text: $0.text) }
    .onChange(of: agent?.status, initial: true) { _, s in chat.fast = s == "working" }
    .onChange(of: "\(agent?.status ?? "")|\(agent?.proactiveAt ?? 0)", initial: true) { model.proactiveSeen(agentId) }
    .defaultScrollAnchor(.bottom, for: .sizeChanges)
    .scrollPosition($scroll)
    .scrollEdgeEffectStyle(.hard, for: .all)
    .onChange(of: sent) { toBottom() }
    .onChange(of: chat.pending.count) { toBottom() }
    .onChange(of: focused) { _, on in
      if on { toBottom() } else { browsing = false }
    }
    .scrollDismissesKeyboard(.interactively)
    .overlay {
      if !chat.loaded {
        if let error = chat.error {
          ContentUnavailableView("Can’t load this chat", systemImage: "exclamationmark.bubble", description: Text(error))
        } else {
          ProgressView()
        }
      } else if chat.items.isEmpty && chat.pending.isEmpty {
        ContentUnavailableView("No messages yet", systemImage: "text.bubble")
      }
    }
  }

  /// After the layout settles (the keyboard, the bar losing its attachments).
  private func toBottom() {
    Task {
      try? await Task.sleep(for: .milliseconds(250))
      withAnimation(.snappy) { scroll.scrollTo(edge: .bottom) }
    }
  }

  // MARK: composer

  /// The text after "/" (or a Codex skill's "$") while the draft is still a bare name.
  private var slashQuery: String? {
    guard draft.hasPrefix("/") || draft.hasPrefix("$"), !draft.contains(where: \.isWhitespace) else { return nil }
    return String(draft.dropFirst())
  }

  /// What the list offers: after "$" only the skills named that way.
  private var listed: [SlashCommand]? {
    guard let commands else { return nil }
    return draft.hasPrefix("$") ? commands.filter { $0.trigger == "$" } : commands
  }

  private func draftChanged(_ d: String) {
    if d.hasPrefix("/") || d.hasPrefix("$"), commands == nil { loadCommands() }
    // typing a name of your own: the narrowing list takes over
    if browsing, d.hasPrefix("/") || d.hasPrefix("$") { browsing = false }
  }

  /// "+" → Skills: an empty message starts with "/" and narrows as you type; over a written one, the whole list.
  private func pickSkill() {
    if commands == nil { loadCommands() }
    if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      draft = "/"
    } else {
      browsing = true
    }
    focused = true
  }

  /// The terminal is open here: the composer types into it, as the Mac's terminal does.
  private var termOpen: Bool { showsTerminal && term.phase == .open }

  /// Raw keys reach the session: the open terminal, or a live session through the Mac.
  private var keysAllowed: Bool { termOpen || chat.keysAllowed }

  private var bottomBar: some View {
    VStack(spacing: 6) {
      if !showsTerminal { moment }
      if let q = browsing ? "" : slashQuery, focused, let listed {
        SlashList(commands: listed, query: q) { c in
          // a skill runs from the start of the message: in front of what is written
          let rest = browsing ? draft.trimmingCharacters(in: .whitespacesAndNewlines) : ""
          draft = c.token + " " + rest
          browsing = false
          sent += 1
        }
        .transition(.move(edge: .bottom).combined(with: .opacity))
      }
      if let error = chat.error, chat.loaded {
        Text(error)
          .font(.footnote)
          .foregroundStyle(Theme.failed)
          .multilineTextAlignment(.center)
          .padding(.horizontal, 24)
          .onTapGesture { chat.error = nil }
      }
      // the keys a phone keyboard lacks are the terminal's; Chat answers with its own buttons, as chat apps do
      if mode == .terminal && (keysAllowed || focused) {
        KeyRow(keys: keysAllowed, hides: focused) { seq in
          model.sending {
            sent += 1
            if termOpen, term.key(seq) { return }
            Task { await chat.key(seq, api: chatAPI) }
          }
        } hide: {
          focused = false
        }
      }
      if !attached.isEmpty { ChatAttachmentStrip(items: $attached) }
      Composer(
        text: $draft, focused: $focused, enabled: termOpen || chat.canSend, busy: preparing,
        attached: attached.count, attachedReady: attached.allSatisfy { $0.path != nil },
        // a photo or file goes to the Mac as it is picked, so this asks before the picker
        pickPhotos: { model.sending { pickingPhotos = true } }, pickFiles: { model.sending { pickingFiles = true } }, pickSkill: pickSkill,
        placeholder: chat.loaded && !chat.canSend && !termOpen ? (chat.reason ?? "Read-only") : "Message"
      ) { model.sending { send() } }
    }
    .animation(.snappy(duration: 0.2), value: slashQuery == nil && !browsing)
    .animation(.snappy(duration: 0.2), value: attached.isEmpty)
    .photosPicker(isPresented: $pickingPhotos, selection: $picked, maxSelectionCount: max(1, ChatAttachment.most - attached.count), matching: .images)
    .fileImporter(isPresented: $pickingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      if case .success(let urls) = result { addFiles(urls) }
    }
    .onChange(of: picked) { _, items in Task { await addPhotos(items) } }
  }

  private var moment: some View {
    ChatMoment(chat: agentId, typing: focused || (showsTerminal && term.typing), overTerminal: showsTerminal, room: room) {
      momentPlan($0)
    } unfold: {
      focused = false
      term.endTyping()
    }
  }

  /// A moment's Yes: the Mac has sent the message, or it goes into the field here for you to finish.
  private func momentPlan(_ plan: MomentPlan) {
    guard let text = plan.draft, !text.isEmpty else { return }
    if plan.action == "send" {
      sent += 1
      if model.isDemo { Task { await chat.send(text, api: nil) } }
      return
    }
    draft = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? text : draft + "\n" + text
    model.proactive.typed[agentId] = draft
    focused = true
  }

  /// The composer's text, photos and files into the session: its open terminal here, or through the Mac.
  private func send() {
    let text = SlashList.canonical(draft.trimmingCharacters(in: .whitespacesAndNewlines), in: commands)
    let sending = attached
    draft = ""
    model.proactive.typed[agentId] = nil
    withAnimation(.snappy) { attached = [] }
    sent += 1
    if model.isDemo, agentId.hasPrefix("codex-new-") {
      Task {
        try? await Task.sleep(for: .seconds(1))
        model.demoFirstMessage(agentId, text)
      }
    }
    if termOpen, term.submit(text, files: sending, codex: agent?.typesPaths == true) { return }
    Task { await deliver(text, sending) }
  }

  /// Through the Mac's /send (which wakes a chat that isn't running). Refused: the message goes back in the composer,
  /// and any launch question is shown before retrying.
  private func deliver(_ text: String, _ files: [ChatAttachment], after: String? = nil) async {
    if await chat.send(text, files: files, codex: agent?.typesPaths == true, after: after, api: chatAPI) { return }
    draft = text
    attached = files
    if let e = chat.launchQuestion {
      chat.launchQuestion = nil
      ask(e, then: .send(text, files))
    }
  }

  /// Resume: the Mac starts the chat (`POST /resume`, as the Mac's own Resume), then its terminal shows. In the demo
  /// the terminal shows at once.
  private func resume(after: String? = nil) async {
    guard !model.isDemo, let api = chatAPI else {
      resumed = true
      return
    }
    resuming = true
    defer { resuming = false }
    do {
      try await api.resume(agentId)
    } catch let e as APIError where e.canAskToLaunch(after: after) {
      ask(e, then: .resume)
      return
    } catch {
      chat.error = ChatModel.describe(error)
      return
    }
    resumed = true
    term.reconnect(chatAPI)
  }

  private func ask(_ refusal: APIError, then: RetryAction) {
    retryAction = then
    launchQuestion = refusal
  }

  /// Prepare the chat on its computer before repeating the original action.
  private func prepareAndRetry(_ refusal: APIError) async {
    let then = retryAction
    retryAction = nil
    preparing = true
    defer { preparing = false }
    do {
      try await model.prepareLaunch(refusal, agentKind: agent?.agentKind ?? "claude", account: agent?.account, for: agentId)
    } catch {
      chat.error = ChatModel.describe(error)
      return
    }
    switch then {
    case .send(let text, let files):
      draft = ""
      withAnimation(.snappy) { attached = [] }
      await deliver(text, files, after: refusal.code)
    case .resume:
      await resume(after: refusal.code)
    case .branch:
      await branch(after: refusal.code)
    case nil:
      break
    }
  }

  /// Each picked photo goes to the Mac now, so Send only pastes its path. In the demo there is no Mac to send it to.
  private func addPhotos(_ items: [PhotosPickerItem]) async {
    guard !items.isEmpty else { return }
    picked = []
    let stamp = Date.now.formatted(.iso8601.year().month().day().time(includingFractionalSeconds: false).dateTimeSeparator(.standard))
      .replacingOccurrences(of: ":", with: "-")
    for (i, item) in items.enumerated() {
      guard let data = try? await item.loadTransferable(type: Data.self), let (jpeg, thumb) = ChatAttachment.jpeg(data) else { continue }
      add(ChatAttachment(name: "photo-\(stamp)-\(i + 1).jpg", thumb: thumb), data: jpeg)
    }
  }

  /// Files from the Files app (iCloud Drive, On My iPhone, other apps' providers), read while access is granted.
  private func addFiles(_ urls: [URL]) {
    for url in urls.prefix(max(0, ChatAttachment.most - attached.count)) {
      let open = url.startAccessingSecurityScopedResource()
      defer { if open { url.stopAccessingSecurityScopedResource() } }
      guard let data = try? Data(contentsOf: url) else {
        chat.error = "Couldn’t read \(url.lastPathComponent)."
        continue
      }
      guard data.count <= ChatAttachment.maxBytes else {
        chat.error = "\(url.lastPathComponent) is over 30 MB, the most a chat takes."
        continue
      }
      let image = ChatAttachment.mime(url.lastPathComponent).hasPrefix("image/") ? UIImage(data: data) : nil
      add(ChatAttachment(name: url.lastPathComponent, thumb: image), data: data)
    }
  }

  /// Notes from the Journal, each a card above the field until the Mac has written its file (its path then), as the
  /// Mac's Add to chat (web Journal.jsx); a note already there is not added twice.
  private func addNotes(_ notes: [Note]) {
    for n in notes where !attached.contains(where: { $0.note?.id == n.id }) && attached.count < ChatAttachment.most {
      let item = ChatAttachment.note(n, demo: model.isDemo)
      let id = item.id
      withAnimation(.snappy) { attached.append(item) }
      if let first = n.images.first {
        Task {
          let thumb = await NoteFiles.shared.image(n.id, first.name, api: model.api)
          if let k = attached.firstIndex(where: { $0.id == id }) { attached[k].thumb = thumb }
        }
      }
      guard !model.isDemo, let api = model.api else { continue }
      Task {
        do {
          let file = try await api.noteForChat(n.id)
          if let k = attached.firstIndex(where: { $0.id == id }) {
            attached[k].path = file.path
            attached[k].note?.chatPath = file.chatPath
          }
        } catch {
          if let k = attached.firstIndex(where: { $0.id == id }) { attached[k].failed = true }
          chat.error = "Couldn’t get “\(item.name)” from the Mac. Remove it and try again."
        }
      }
    }
  }

  /// Shows the attachment above the field and sends it to the Mac; its path arrives when the Mac has it.
  private func add(_ item: ChatAttachment, data: Data) {
    var item = item
    if model.isDemo { item.path = item.name }
    withAnimation(.snappy) { attached.append(item) }
    guard !model.isDemo, let api = chatAPI else { return }
    let id = item.id
    Task {
      do {
        let path = try await api.upload(name: item.name, data: data, mime: ChatAttachment.mime(item.name))
        if let k = attached.firstIndex(where: { $0.id == id }) { attached[k].path = path }
      } catch {
        if let k = attached.firstIndex(where: { $0.id == id }) { attached[k].failed = true }
        chat.error = "Couldn’t send \(item.isImage ? "the photo" : item.name) to the Mac. Remove it and try again."
      }
    }
  }


  private func loadCommands() {
    if model.isDemo {
      commands = Fixtures.commands
      return
    }
    guard let api = chatAPI, !loadingCommands else { return }
    loadingCommands = true
    Task {
      commands = try? await api.commands(agentId)  // nil: asked again at the next key
      loadingCommands = false
    }
  }

  /// Another chat waiting for you: the one waiting longest.
  private var next: Agent? { ChatOrder.home(model.live).needs.first { $0.id != agentId } }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    ToolbarItem(placement: .principal) {
      Button { switching = true } label: {
        VStack(spacing: 1) {
          HStack(spacing: 4) {
            Text(agent?.title ?? "Chat").font(.headline).lineLimit(1)
            Image(systemName: "chevron.down.circle.fill")
              .font(.footnote)
              .symbolRenderingMode(.hierarchical)
              .foregroundStyle(.secondary)
          }
          Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .padding(.horizontal, 6)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .keyboardShortcut("k", modifiers: .command)
      .accessibilityLabel(agent?.title ?? "Chat")
      .accessibilityValue(subtitle)
      .accessibilityHint("Goes to another chat.")
    }
    if let agent {
      ToolbarItem(placement: .topBarTrailing) {
        Button("Notes", systemImage: "book.pages") { showNotes = true }
          .disabled(!chat.canSend && !termOpen)
      }
      ToolbarItem(placement: .topBarTrailing) {
        Menu("More", systemImage: "ellipsis") {
          Button(agent.pinned == true ? "Unpin" : "Pin", systemImage: agent.pinned == true ? "pin.slash" : "pin") {
            Task { await model.patch(agent.id, ["pinned": agent.pinned != true]) }
          }
          Button("Show on Map", systemImage: "map") {
            model.mapFocus = agent.spaceId
            model.tab = .map
          }
          // As on the Mac: a new chat with this conversation so far; a chat with no message yet has nothing to copy.
          if agent.canBranch {
            Button("Branch…", systemImage: "arrow.triangle.branch") {
              branchName = ""
              branching = true
            }
            .disabled(agent.lastPrompt?.isEmpty != false && agent.lastReply?.isEmpty != false)
          }
          Divider()
          if agent.archived == true {
            Button("Unarchive", systemImage: "tray.and.arrow.up") { model.unarchive(agent) }
          } else {
            Button("Archive", systemImage: "archivebox", role: .destructive) {
              Task { await model.patch(agent.id, ["archived": true]) }
            }
          }
        }
      }
    }
  }

  private func branch(after: String? = nil) async {
    if !branchName.trimmingCharacters(in: .whitespaces).isEmpty, !(await model.maySend()) { return branching = true }
    do {
      openChat(try await model.branchChat(agentId, name: branchName))
    } catch let e as APIError where e.canAskToLaunch(after: after) {
      ask(e, then: .branch)
    } catch {
      branchError = error.localizedDescription
    }
  }

  private var subtitle: String {
    guard let agent else { return "" }
    let via: String? =
      switch chat.sendVia {
      case "attach": nil
      case "resume": "asleep, wakes when you write"
      case "vscode": "in VS Code"
      default: chat.loaded ? "read-only" : nil
      }
    let place = agent.projectId == nil ? model.space(agent.spaceId)?.title : model.projectTitle(model.space(agent.spaceId), agent.projectId)
    return [Theme.label(agent.status), place, via].compactMap { $0 }.joined(separator: " · ")
  }
}

/// "● Next": another chat waits for you; a tap opens it.
private struct NextChip: View {
  let agent: Agent
  let go: () -> Void

  var body: some View {
    Button(action: go) {
      HStack(spacing: 5) {
        StatusDot(status: "needs_input", size: 7).accessibilityHidden(true)
        Text("Next").font(.footnote.weight(.semibold))
        Image(systemName: "chevron.right").font(.caption2.weight(.bold))
      }
      .padding(.horizontal, 11)
      .frame(height: 32)
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .glassEffect(.regular.interactive(), in: .capsule)
    .accessibilityLabel("Next: \(agent.title) needs you")
  }
}

/// The keys a phone keyboard lacks (web Chat.jsx KEYS), one tap each, as the web phone's key row; while the keyboard
/// is up, a last key puts it away (an iPhone keyboard has none).
private struct KeyRow: View {
  let keys: Bool
  let hides: Bool
  let onKey: (String) -> Void
  let hide: () -> Void

  private static let all: [(label: String, name: String, seq: String)] = [
    ("Esc", "Escape", "\u{1B}"),
    ("\u{2191}", "Up", "\u{1B}[A"),
    ("\u{2193}", "Down", "\u{1B}[B"),
    ("Enter", "Enter", "\r"),
    ("Tab", "Tab", "\t"),
    ("\u{21E7}Tab", "Shift-Tab", "\u{1B}[Z"),
    ("^C", "Control-C", "\u{03}"),
  ]

  var body: some View {
    GlassEffectContainer(spacing: 6) {
      HStack(spacing: 6) {
        if keys {
          ForEach(Self.all, id: \.label) { k in
            key(k.name) { onKey(k.seq) } label: {
              Text(k.label).lineLimit(1).minimumScaleFactor(0.8).frame(maxWidth: .infinity)
            }
          }
        } else {
          Spacer()
        }
        if hides {
          key("Hide Keyboard", action: hide) {
            Image(systemName: "keyboard.chevron.compact.down").frame(width: 40)
          }
        }
      }
      .font(.footnote.weight(.semibold))
    }
    .padding(.horizontal, 12)
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)  // seven keys in one row: larger sizes squeeze their labels
  }

  private func key(_ name: String, action: @escaping () -> Void, @ViewBuilder label: () -> some View) -> some View {
    Button(action: action) {
      label().frame(height: 34).contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .glassEffect(.regular.interactive(), in: .capsule)
    .accessibilityLabel(name)
  }
}

/// The message field in a glass capsule and the send button. The field's glass is not interactive: that kind follows
/// the finger, which is for buttons, and a field needs touch and hold on its text to place the caret.
private struct Composer: View {
  @Binding var text: String
  @Binding var focused: Bool
  @FocusState private var field: Bool
  let enabled: Bool
  /// The chat is starting: the send button spins.
  let busy: Bool
  /// Photos and files above the field, and whether each is on the Mac yet (Send waits for them).
  let attached: Int
  let attachedReady: Bool
  let pickPhotos: () -> Void
  let pickFiles: () -> Void
  let pickSkill: () -> Void
  let placeholder: String
  let onSend: () -> Void

  /// One line of text with its padding: the height of the empty field.
  private static let row: CGFloat = 46

  private var canSend: Bool {
    enabled && attachedReady && (attached > 0 || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
  }

  var body: some View {
    // "+" and send sit in boxes as tall as one line of text and hug the bottom, so their centres line up with each
    // other and with the first line, and stay at the last line as the text grows (as in Messages and ChatGPT)
    HStack(alignment: .bottom, spacing: 0) {
      Menu {
        Button("Photos", systemImage: "photo.on.rectangle", action: pickPhotos)
        Button("Files", systemImage: "folder", action: pickFiles)
        // "/" is on the keyboard's second page: skills one tap away, as in the agent's own "/" menu
        Button("Skills and commands", systemImage: "command", action: pickSkill)
      } label: {
        Image(systemName: "plus")
          .font(.system(size: 19, weight: .medium))
          .frame(width: 44, height: Self.row)
          .contentShape(.rect)
      }
      .disabled(!enabled || attached >= ChatAttachment.most)
      .accessibilityLabel("Attach")
      TextField(placeholder, text: $text, axis: .vertical)
        .lineLimit(1...6)
        .focused($field)
        .onChange(of: field) { _, on in if focused != on { focused = on } }
        .onChange(of: focused, initial: true) { _, on in if field != on { field = on } }
        .disabled(!enabled)
        .padding(.vertical, 12)
        .frame(minHeight: Self.row)
      Button(action: onSend) {
        Group {
          if busy {
            ProgressView().controlSize(.small)
          } else {
            Image(systemName: "arrow.up")
              .font(.system(size: 15, weight: .bold))
              .foregroundStyle(canSend ? Color.white : Color(.tertiaryLabel))
          }
        }
        .frame(width: 32, height: 32)
        .background(canSend && !busy ? AnyShapeStyle(Theme.accent) : AnyShapeStyle(Color(.tertiarySystemFill)), in: .circle)
        .frame(width: 46, height: Self.row)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .disabled(!canSend || busy)
      .accessibilityLabel("Send")
    }
    .glassEffect(.regular, in: .rect(cornerRadius: 23))
    .padding(.horizontal, 12)
    .padding(.top, 4)
    .padding(.bottom, 8)
  }
}

/// The notes of a chat's project and its Space's General (web Chat.jsx notes picker). A tap attaches the note to the
/// message being written, as a card above it; nothing is sent until you tap send.
/// The notes of the chat's project: a tap adds one to the message; touch and hold opens it (Add to This Chat first).
private struct NotesForChat: View {
  @Environment(AppModel.self) private var model
  let agent: Agent
  let add: ([Note]) -> Void
  @State private var opened: Compose?

  var body: some View {
    let space = model.space(agent.spaceId)
    let mine = model.journal.notes.filter { $0.spaceId == agent.spaceId && ($0.projectId == agent.projectId || $0.projectId == nil) }
    let groups: [(String, [Note])] = [
      (model.projectTitle(space, agent.projectId), mine.filter { $0.projectId == agent.projectId && agent.projectId != nil }),
      ("\(space?.title ?? "Space") · General", mine.filter { $0.projectId == nil }),
    ].filter { !$0.1.isEmpty }
    NavigationStack {
      List {
        ForEach(groups, id: \.0) { title, notes in
          Section {
            ForEach(notes) { n in
              Button { add([n]) } label: {
                VStack(alignment: .leading, spacing: 3) {
                  if let t = n.title, !t.isEmpty { Text(t).font(.body.weight(.semibold)) }
                  if let text = n.text, !text.isEmpty { Text(text).font(.subheadline).foregroundStyle(.secondary).lineLimit(3) }
                  Text(n.date.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.tertiary)
                }
                .foregroundStyle(.primary)
              }
              .contextMenu {
                Button("Add to This Chat", systemImage: "text.bubble") { add([n]) }
                Button("Open", systemImage: "doc.text") { opened = Compose(note: n, chat: agent) }
              }
            }
          } header: {
            HStack {
              Text(title)
              Spacer()
              Button("Add All") { add(notes) }
                .font(.caption.weight(.semibold))
                .textCase(nil)
            }
          }
        }
      }
      .overlay {
        if groups.isEmpty {
          ContentUnavailableView("No notes here yet", systemImage: "book.closed", description: Text("Notes in this chat’s project show up here."))
        }
      }
      .navigationTitle("Notes")
      .navigationSubtitle("Nothing is sent until you tap send")
      .navigationBarTitleDisplayMode(.inline)
      .sheet(item: $opened) { NoteEditor(compose: $0) }
    }
  }
}
