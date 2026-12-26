import RealKit
import SwiftUI

/// New chat, as the Mac's (web NewAgentForm.jsx): the first message, a name (optional: the agent names it), the agent,
/// the Space and project, and where it runs. Start runs it on the Mac and opens it here.
struct NewChatSheet: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let start: AppModel.NewChat

  @State private var prompt = ""
  @State private var name = ""
  @State private var spaceId: String?
  @State private var projectId: String?
  @State private var busy = false
  @State private var error: String?
  /// Start was refused: the agent hasn't trusted the folder yet (asked as Trust and Start).
  @State private var untrusted: APIError?
  @FocusState private var promptFocused: Bool
  /// The last choices, as the Mac remembers them per Space: where a project's chat runs, and the agent.
  @AppStorage("newChatRunIn") private var runIn = "root"
  @AppStorage("newChatAgent") private var agentKind = "claude"
  /// A project in Git: the copy it runs in (its path), or "project" / "root"; remembered per project.
  @State private var copyPick: String?

  private var spaces: [Space] { model.spaces.filter { !$0.isOther } }
  private var space: Space? { spaces.first { $0.id == spaceId } }
  /// The remembered agent when this Space's Mac offers it, else Claude Code.
  private var kind: String { space?.offers(agentKind) == true ? agentKind : "claude" }
  private var kinds: [String] { space?.agentKinds ?? ["claude"] }
  private var trimmedPrompt: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var agentName: String { AgentKind.name(kind) }
  private var account: Space.Account? { space?.accounts?[kind] }
  private var canStart: Bool { space != nil && !busy && model.isReady(for: spaceId) }
  private var project: Project? { space?.projects?.first { $0.id == projectId } }
  private var copies: [Project.Checkout] { project?.checkouts ?? [] }
  private var copyKey: String { "newChatRunIn.\(spaceId ?? "")/\(projectId ?? "")" }
  /// Where it runs: "checkout" (a copy, `copyPick`), "project" or "root".
  private var runsIn: String {
    guard projectId != nil else { return "root" }
    guard !copies.isEmpty else { return runIn }
    return copyPick == "root" || copyPick == "project" ? copyPick! : "checkout"
  }
  private var footer: String {
    guard projectId != nil else { return "A General chat runs in the Space folder." }
    if copies.isEmpty { return runIn == "root" ? "Runs in the Space folder and belongs to the project." : "Runs inside the project’s folder." }
    if kind != "claude" && kind != "codex" { return runsIn == "checkout" ? "\(agentName) runs in this copy." : "\(agentName) runs outside the copies." }
    if runsIn == "checkout" { return "Runs in this copy: the agent reads its AGENTS.md and CLAUDE.md." }
    return kind == "codex"
      ? "Codex won’t read the repository’s AGENTS.md here. Run it in a copy."
      : "Runs outside the copies; Claude also loads \(copies[0].name)’s CLAUDE.md."
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          // Add to Chat… in a new chat: the note goes into the first message, as its file
          if let note = start.note {
            Label(note.title?.isEmpty == false ? note.title! : (note.text ?? "").split(separator: "\n").first.map(String.init) ?? "Note", systemImage: "book.pages")
              .lineLimit(1)
              .foregroundStyle(.secondary)
          }
          TextField(start.note == nil ? "What should it do? (optional)" : "What should it do with the note?", text: $prompt, axis: .vertical)
            .lineLimit(3...10)
            .focused($promptFocused)
        } footer: {
          Text("\(agentName) starts with it, or waits for you if it is empty.")
        }

        Section {
          TextField("Optional", text: $name)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        } header: {
          Text("Name")
        } footer: {
          if name.isEmpty { Text("Left empty, \(agentName) names it. You can rename it later.") }
        }

        if kinds.count > 1 {
          Section {
            let pick = Binding(get: { kind }, set: { agentKind = $0 })
            if kinds.count <= 3 {
              // a few fit side by side; more are a list, as names like Antigravity and Qwen Code don't fit in thirds
              Picker("Agent", selection: pick) {
                ForEach(kinds, id: \.self) { Text(AgentKind.name($0)).tag($0) }
              }
              .pickerStyle(.segmented)
              .listRowBackground(Color.clear)
              .listRowInsets(EdgeInsets())
            } else {
              Picker("Agent", selection: pick) {
                ForEach(kinds, id: \.self) { Text(AgentKind.name($0)).tag($0) }
              }
              .pickerStyle(.inline)
              .labelsHidden()
            }
          } header: {
            Text("Agent")
          } footer: {
            if let account {
              if account.signIn == "terminal" {
                // it signs in inside its chat: nothing to sign in to here (web NewAgentForm)
                if account.loggedIn == false {
                  Text("Not set up: type \(AgentKind.signInCommand(kind)) in a \(agentName) chat.")
                } else if let model = account.label {
                  Text("Model: \(model)")
                }
              } else if account.problem == "unavailable" {
                Text("Sign-in status unavailable.")
              } else if account.loggedIn == false {
                Text("Sign in to \(agentName) on your computer.")
              } else if account.loggedIn == true {
                Text(account.email.map { "Signed in as \($0)" } ?? "Signed in")
              }
            }
          }
        }

        Section {
          Picker("Space", selection: $spaceId) {
            ForEach(spaces) { sp in Text(model.spaceLabel(sp)).tag(Optional(sp.id)) }
          }
          Picker("Project", selection: $projectId) {
            Text("General").tag(String?.none)
            ForEach(space?.projects ?? []) { p in Text(p.title).tag(Optional(p.id)) }
          }
          if !copies.isEmpty {
            // a project in Git: its copies (the main one first), its folder when that holds them, the Space folder
            Picker("Runs in", selection: Binding(get: { copyPick ?? copies[0].path }, set: { copyPick = $0 })) {
              ForEach(copies, id: \.path) { c in Text("\(c.name) · \(c.branch ?? "copy")").tag(c.path) }
              if !copies.contains(where: { $0.path == project?.path }) { Text("Project folder").tag("project") }
              Text("Space folder").tag("root")
            }
          } else if projectId != nil {
            Picker("Runs in", selection: $runIn) {
              Text("Space folder").tag("root")
              Text("Project folder").tag("project")
            }
          }
        } footer: {
          Text(footer)
        }

        if let error {
          Section { Text(error).foregroundStyle(Theme.failed) }
        }
      }
      .navigationTitle("New chat")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          if busy {
            ProgressView()
          } else {
            Button("Start", systemImage: "arrow.up") { Task { await create() } }
              .buttonStyle(.glassProminent)
              .disabled(!canStart)
              // from Start, as the system's own confirmations come from the button that asked
              .trustDialog($untrusted, agentKind: kind) { e in Task { await trustAndStart(e) } }
          }
        }
      }
      .onChange(of: spaceId) { _, _ in
        if let p = projectId, space?.projects?.contains(where: { $0.id == p }) != true { projectId = nil }
      }
      .onChange(of: projectId, initial: true) { _, _ in
        // the copy picked last time in this project, while it is still one; else the main copy
        let last = UserDefaults.standard.string(forKey: copyKey)
        copyPick = last == "root" || last == "project" || copies.contains(where: { $0.path == last }) ? last : copies.first?.path
      }
    }
    .onAppear {
      spaceId = start.spaceId.flatMap { id in spaces.first { $0.id == id }?.id } ?? spaces.first?.id
      projectId = start.projectId
      (prompt, name) = (start.prompt, start.name)
      promptFocused = start.momentId == nil  // an idea's message is there to read first
      #if DEBUG
        // a screenshot of Runs in: no keyboard over it
        if UserDefaults.standard.string(forKey: "RealNewChatProject") != nil { promptFocused = false }
      #endif
    }
    #if DEBUG
      .task {
        guard Fixtures.newChat != nil, Fixtures.create else { return }
        if name.isEmpty && prompt.isEmpty { name = "try-codex" }
        try? await Task.sleep(for: .seconds(1.5))
        await create()
      }
    #endif
    .interactiveDismissDisabled(busy || !prompt.isEmpty)
  }

  /// `trusted`: again after Trust and Start, so a second refusal shows as it is.
  private func create(trusted: Bool = false) async {
    guard trusted || canStart, let spaceId else { return }
    busy = true
    error = nil
    // an empty chat sends nothing; a message, a note or a name does
    if !trimmedPrompt.isEmpty || !trimmedName.isEmpty || start.note != nil, !(await model.maySend()) { return busy = false }
    var body: [String: Any] = ["spaceId": spaceId, "runIn": runsIn, "agentKind": kind]
    if let projectId { body["projectId"] = projectId }
    if runsIn == "checkout", let copy = copyPick ?? copies.first?.path { body["checkout"] = copy }
    if !copies.isEmpty { UserDefaults.standard.set(copyPick, forKey: copyKey) }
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
    do {
      let id = try await model.createChat(body)
      if let note = start.note { await model.journal.handoff(note, to: id, api: model.api) }
      if let moment = start.momentId { model.ideaStarted(moment, chat: id) }
      dismiss()
      model.opening = id
      return
    } catch let e as APIError where e.isUntrusted && !trusted {
      untrusted = e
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
      try await model.trustFolder(refusal, agentKind: kind, for: spaceId)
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
