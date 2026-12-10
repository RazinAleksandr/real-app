import RealKit
import SwiftUI

/// New chat, as the Mac's (web NewAgentForm.jsx): the first message, a name, the agent, the Space and project, and
/// where it runs. Start runs it on the Mac and opens it here.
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
  @FocusState private var promptFocused: Bool
  /// The last choices, as the Mac remembers them per Space: where a project's chat runs, and the agent.
  @AppStorage("newChatRunIn") private var runIn = "root"
  @AppStorage("newChatAgent") private var agentKind = "claude"

  private var spaces: [Space] { model.spaces.filter { !$0.isOther } }
  private var space: Space? { spaces.first { $0.id == spaceId } }
  private var kind: String { space?.offersCodex == true ? agentKind : "claude" }
  private var trimmedPrompt: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
  /// The name typed, or one made from the message's first words.
  private var finalName: String {
    let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return typed.isEmpty ? Self.slug(trimmedPrompt) : typed
  }
  private var canStart: Bool {
    space != nil && !finalName.isEmpty && !busy
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("What should it do? (optional)", text: $prompt, axis: .vertical)
            .lineLimit(3...10)
            .focused($promptFocused)
        } footer: {
          Text("\(kind == "codex" ? "Codex" : "Claude Code") starts with it, or waits for you if it is empty.")
        }

        Section {
          TextField(Self.slug(trimmedPrompt).isEmpty ? "fix-flaky-tests" : Self.slug(trimmedPrompt), text: $name)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        } header: {
          Text("Name")
        } footer: {
          if name.isEmpty && !trimmedPrompt.isEmpty { Text("Left empty, it is made from the message.") }
        }

        if space?.offersCodex == true {
          Section("Agent") {
            Picker("Agent", selection: $agentKind) {
              Text("Claude Code").tag("claude")
              Text("Codex").tag("codex")
            }
            .pickerStyle(.segmented)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
          }
        }

        Section {
          Picker("Space", selection: $spaceId) {
            ForEach(spaces) { sp in Text(sp.title).tag(Optional(sp.id)) }
          }
          Picker("Project", selection: $projectId) {
            Text("General").tag(String?.none)
            ForEach(space?.projects ?? []) { p in Text(p.title).tag(Optional(p.id)) }
          }
          if projectId != nil {
            Picker("Runs in", selection: $runIn) {
              Text("Space folder").tag("root")
              Text("Project folder").tag("project")
            }
          }
        } footer: {
          Text(projectId == nil
            ? "A General chat runs in the Space folder."
            : runIn == "root" ? "Runs in the Space folder and belongs to the project." : "Runs inside the project’s folder.")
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
          }
        }
      }
      .onChange(of: spaceId) { _, _ in
        if let p = projectId, space?.projects?.contains(where: { $0.id == p }) != true { projectId = nil }
      }
    }
    .onAppear {
      spaceId = start.spaceId.flatMap { id in spaces.first { $0.id == id }?.id } ?? spaces.first?.id
      projectId = start.projectId
      promptFocused = true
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

  private func create() async {
    guard canStart, let spaceId else { return }
    busy = true
    error = nil
    var body: [String: Any] = ["spaceId": spaceId, "runIn": projectId == nil ? "root" : runIn, "agentKind": kind]
    if let projectId { body["projectId"] = projectId }
    if !trimmedPrompt.isEmpty { body["prompt"] = trimmedPrompt }
    // a name made from the message gets -2, -3… when the Space has it already; a typed one is yours to change
    let made = name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    for n in 1...(made ? 9 : 1) {
      body["name"] = n == 1 ? finalName : "\(finalName)-\(n)"
      do {
        let id = try await model.createChat(body)
        dismiss()
        model.opening = id
        return
      } catch let e as APIError where e.code == "name_taken" && made {
        continue
      } catch {
        self.error = error.localizedDescription
        break
      }
    }
    busy = false
  }

  /// "Fix the flaky session test, please" → "fix-the-flaky-session"
  static func slug(_ text: String) -> String {
    let words = text.lowercased()
      .components(separatedBy: CharacterSet.alphanumerics.inverted)
      .filter { !$0.isEmpty }
    var out = ""
    for w in words.prefix(5) {
      let next = out.isEmpty ? w : out + "-" + w
      if next.count > 32 { break }
      out = next
    }
    return out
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
