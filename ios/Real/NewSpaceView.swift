import RealKit
import SwiftUI

/// New Space, as the Mac's (web NewSpaceDialog): a name and a folder on the Mac. The folder follows the name (in the
/// folder most Spaces sit in) until you change it; below, the folders where chats outside every Space ran. The Mac
/// makes the folder when it is missing, and its refusal shows here in its own words.
struct NewSpaceSheet: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  /// Opens a Space: the new one, or the one that already has the folder.
  let open: (String) -> Void

  @State private var name = ""
  @State private var folder = ""
  /// The folder was typed or picked: it no longer follows the name.
  @State private var folderSet = false
  @State private var busy = false
  @State private var error: String?
  /// The Space that already has this folder (`exists`).
  @State private var existing: String?
  @FocusState private var nameFocused: Bool
  /// The machine it goes on (several machines); nil: the first.
  @State private var machineId: String?

  private var machine: Machine? { model.machines.first { $0.id == machineId } ?? model.machines.first }
  /// The chats and Spaces of that machine: the folder suggestions and roots are its.
  private func onMachine(_ id: String) -> Bool { model.isDemo || model.machine(for: id) === machine }
  private var roots: [String] { model.spaces.filter { !$0.isOther && onMachine($0.id) }.compactMap(\.root) }
  private var canCreate: Bool { !trimmed(name).isEmpty && !trimmed(folder).isEmpty && !busy && (model.isDemo || machine?.isReady == true) }

  var body: some View {
    NavigationStack {
      Form {
        if model.machines.count > 1 {
          Section("Where") {
            Picker("Where", selection: Binding(get: { machine?.id ?? "" }, set: { machineId = $0 })) {
              ForEach(model.machines) { m in
                Text(m.isReady ? m.name : "\(m.name) · offline").tag(m.id)
              }
            }
          }
        }
        Section("Name") {
          TextField("Acme", text: $name)
            .focused($nameFocused)
            .submitLabel(.done)
            .onSubmit(create)
        }
        Section {
          TextField("~/work/acme", text: $folder)
            .font(.body.monospaced())
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .onSubmit(create)
        } header: {
          Text("Folder")
        } footer: {
          Text("A folder on \(machine?.name ?? model.macName); Real makes it if it isn’t there. Its folders become the Space’s projects.")
        }
        let found = NewSpace.suggestions(model.agents.filter { onMachine($0.id) }, roots: roots)
        if !found.isEmpty {
          Section("Folders of chats outside your Spaces") {
            ForEach(found, id: \.path) { s in
              Button {
                (folder, folderSet) = (s.path, true)
                if trimmed(name).isEmpty { name = s.title }
              } label: {
                VStack(alignment: .leading, spacing: 2) {
                  Text(s.path).font(.body.monospaced()).foregroundStyle(.primary)
                  Text(s.projects > 0 ? "\(plural(s.chats, "chat")) · \(plural(s.projects, "project"))" : plural(s.chats, "chat"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
              }
              .accessibilityHint("Uses this folder.")
            }
          }
        }
        if let error {
          Section {
            Label(error, systemImage: "exclamationmark.circle").foregroundStyle(Theme.failed)
            if let existing, let sp = model.space(existing) {
              Button("Open \(sp.title)") {
                dismiss()
                open(existing)
              }
            }
          }
        }
      }
      .navigationTitle("New Space")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel", systemImage: "xmark") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          if busy {
            ProgressView()
          } else {
            Button("Create", systemImage: "checkmark", action: create).disabled(!canCreate)
          }
        }
      }
      // the folder follows the name until it is typed or picked; emptied, it follows again
      .onChange(of: name) { _, n in if !folderSet { folder = NewSpace.folder(for: n, roots: roots) } }
      .onChange(of: folder) { _, f in
        if f.isEmpty { folderSet = false } else if f != NewSpace.folder(for: name, roots: roots) { folderSet = true }
        (error, existing) = (nil, nil)
      }
      .onAppear {
        nameFocused = true
        #if DEBUG
          if let n = Fixtures.newSpace, name.isEmpty { name = n }
          if Fixtures.create { nameFocused = false }  // the keyboard would hide the answer
        #endif
      }
      #if DEBUG
        .task {
          guard Fixtures.create else { return }
          try? await Task.sleep(for: .seconds(1))
          create()
        }
      #endif
    }
  }

  private func trimmed(_ s: String) -> String { s.trimmingCharacters(in: .whitespaces) }

  private func create() {
    guard canCreate else { return }
    busy = true
    Task {
      guard await model.maySend() else { return busy = false }
      do {
        let id = try await model.createSpace(title: name, root: folder, on: machine?.id)
        dismiss()
        open(id)
      } catch {
        self.error = error.localizedDescription
        existing = MachineId.add((error as? APIError)?.spaceId, machine?.suffix)
      }
      busy = false
    }
  }
}

/// New project: a name field at the top of Projects (the sidebar's), opened by the "+" of Projects. Create (or
/// Return) makes the folder in the Space's folder; the project then stands open in the list, nothing else opens.
/// ✕, or Return with no name, puts it away; the Mac's refusal shows under it.
struct NewProjectField: View {
  @Environment(AppModel.self) private var model
  let spaceId: String
  /// The new project's id, or nil when it was put away.
  let done: (String?) -> Void
  @State private var name = ""
  @State private var busy = false
  @State private var error: String?
  @FocusState private var focused: Bool

  private var trimmed: String { name.trimmingCharacters(in: .whitespaces) }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 10) {
        Image(systemName: "folder").foregroundStyle(.secondary)
        TextField("Project name", text: $name)
          .focused($focused)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .submitLabel(.done)
          .onSubmit(create)
          .onChange(of: name) { error = nil }
        if busy {
          ProgressView()
        } else {
          Button("Create", action: create)
            .font(.body.weight(.semibold))
            .disabled(trimmed.isEmpty)
          Button("Cancel", systemImage: "xmark.circle.fill") { done(nil) }
            .labelStyle(.iconOnly)
            .foregroundStyle(.secondary)
        }
      }
      .buttonStyle(.borderless)
      if let error {
        Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Theme.failed)
      } else if let root = shortPath(model.space(spaceId)?.root) {
        Text("\(root)/\(trimmed.isEmpty ? "…" : trimmed)").font(.footnote.monospaced()).foregroundStyle(.secondary)
      }
    }
    .onAppear {
      focused = true
      #if DEBUG
        if let n = Fixtures.newProject, name.isEmpty { name = n }
        if Fixtures.create {
          focused = false  // the keyboard would hide the answer
          create()
        }
      #endif
    }
  }

  private func create() {
    guard !trimmed.isEmpty else { return done(nil) }
    guard !busy else { return }
    busy = true
    Task {
      guard await model.maySend() else { return busy = false }
      do {
        done(try await model.createProject(spaceId: spaceId, name: name))
      } catch {
        self.error = error.localizedDescription
        busy = false
      }
    }
  }
}
