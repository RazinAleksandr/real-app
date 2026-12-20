import RealKit
import SwiftUI

/// Computers…: the computers this iPhone is paired with, how each is now, and Rename, Remove, Add Computer….
struct MachinesView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var renaming: Machine?
  @State private var newName = ""
  @State private var removing: Machine?
  @State private var adding = false

  private struct Row: Identifiable {
    let id: String
    let name: String
    let status: String
    let online: Bool
    let machine: Machine?
  }

  /// The demo lists its stand-in machines (screenshots); nothing in them can be changed.
  private var rows: [Row] {
    if model.isDemo {
      let first = Row(id: "mac", name: Fixtures.pairing.mac ?? "Mac", status: "Online", online: true, machine: nil)
      return [first] + model.demoMachines.map { Row(id: $0.suffix, name: $0.info.name, status: $0.info.status, online: $0.info.online, machine: nil) }
    }
    return model.machines.map { Row(id: $0.id, name: $0.name, status: $0.status, online: $0.isReady, machine: $0) }
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          ForEach(rows) { row in
            HStack(spacing: 12) {
              Image(systemName: "circle.fill")
                .font(.system(size: 9))
                .foregroundStyle(row.online ? Theme.open : Color.secondary.opacity(0.5))
                .accessibilityHidden(true)
              VStack(alignment: .leading, spacing: 2) {
                Text(row.name).font(.body.weight(.medium))
                Text(row.status).font(.subheadline).foregroundStyle(.secondary)
              }
            }
            .accessibilityElement(children: .combine)
            .swipeActions {
              if let m = row.machine {
                Button("Remove", role: .destructive) { removing = m }
                Button("Rename") { rename(m) }
              }
            }
            .contextMenu {
              if let m = row.machine {
                Button("Rename…", systemImage: "pencil") { rename(m) }
                Button("Remove…", systemImage: "trash", role: .destructive) { removing = m }
              }
            }
          }
        } footer: {
          Text("Swipe a computer to rename or remove it. Each one is reached through the relay, end-to-end encrypted.")
        }
        Section {
          Button("Add Computer…", systemImage: "plus") { adding = true }
            .disabled(model.isDemo)
        }
      }
      .navigationTitle("Computers")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
      }
      .alert("Rename Computer", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
        TextField("Name", text: $newName)
        Button("Cancel", role: .cancel) {}
        Button("Rename") { if let m = renaming { model.rename(m, to: newName) } }
      } message: {
        Text("The name shows next to its Spaces on this iPhone.")
      }
      .confirmationDialog(
        "Remove \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
        titleVisibility: .visible
      ) {
        Button("Remove", role: .destructive) {
          if let m = removing {
            model.remove(m)
            if model.machines.isEmpty { dismiss() }
          }
        }
      } message: {
        Text("This iPhone stops reaching \(removing?.name ?? "it"). Remove the iPhone there too: on that computer, + → Connect iPhone… lists the paired phones.")
      }
      .sheet(isPresented: $adding) { AddMachineView() }
    }
  }

  private func rename(_ m: Machine) {
    newName = m.name
    renaming = m
  }
}

/// Add Computer…: the pairing screen for one more computer (Scan QR Code or Paste Link); it closes once it is paired.
struct AddMachineView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    PairView(adding: true)
      .overlay(alignment: .topLeading) {
        Button("Close", systemImage: "xmark") { dismiss() }
          .labelStyle(.iconOnly)
          .font(.title3)
          .frame(width: 44, height: 44)
          .padding(.leading, 16)
      }
      .onChange(of: model.paired) { dismiss() }
  }
}
