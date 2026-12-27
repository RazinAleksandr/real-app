// New chat (RealKit NewChat.swift): the folder it starts in, the worktrees it lists, the accounts it offers.
import Foundation
import RealKit

private func decode<T: Decodable>(_ json: String) -> T { try! JSONDecoder().decode(T.self, from: Data(json.utf8)) }

func newChatChecks() {
  let git: Project = decode(
    #"{"id":"atlas","title":"atlas","path":"/w/atlas","checkouts":[{"path":"/w/atlas/atlas-main","branch":"main","main":true},{"path":"/w/atlas/zeta","branch":"feat/a"},{"path":"/w/atlas/alpha","branch":"fix/b"},{"path":"/w/atlas/alpha/inner","branch":"feat/c"}]}"#)
  let clone: Project = decode(#"{"id":"web","title":"web","path":"/w/web","checkouts":[{"path":"/w/web","branch":"main","main":true}]}"#)
  let plain: Project = decode(#"{"id":"notes","title":"notes"}"#)

  check(
    "new chat: the folders of General, a project outside Git, a clone, and a folder that holds copies",
    RunFolder.fixed(nil) == [.root] && RunFolder.fixed(plain) == [.project, .root] && RunFolder.fixed(clone) == [.main, .root]
      && RunFolder.fixed(git) == [.main, .project, .root])
  check(
    "new chat: a project in Git starts in its main copy; a worktree of an earlier chat (its path, kept by older versions) is not taken again",
    RunFolder.initial(git, remembered: nil, runsIn: ["root", "root"]) == .main
      && RunFolder.initial(git, remembered: "/w/atlas/zeta", runsIn: []) == .main && RunFolder.worktree("/w/atlas/zeta").remembered == nil)
  check(
    "new chat: the main copy, the project's and the Space's folder are remembered, while the project has them",
    RunFolder.initial(git, remembered: "root", runsIn: []) == .root && RunFolder.initial(git, remembered: "project", runsIn: []) == .project
      && RunFolder.initial(clone, remembered: "project", runsIn: []) == .main && RunFolder.initial(nil, remembered: "project", runsIn: []) == .root)
  check(
    "new chat: outside Git it goes with most chats of the Space, as on the Mac",
    RunFolder.initial(plain, remembered: nil, runsIn: []) == .root && RunFolder.initial(plain, remembered: nil, runsIn: ["project", nil, "root"]) == .project
      && RunFolder.initial(plain, remembered: nil, runsIn: ["project", "root"]) == .root && RunFolder.initial(plain, remembered: "root", runsIn: ["project"]) == .root)
  check(
    "new chat: a worktree that is gone is not offered, nor is the main copy as one",
    RunFolder.worktree("/w/atlas/zeta").isOffered(in: git) && !RunFolder.worktree("/w/atlas/old").isOffered(in: git)
      && !RunFolder.worktree("/w/atlas/atlas-main").isOffered(in: git) && !RunFolder.worktree("/w/atlas/zeta").isOffered(in: nil))
  check(
    "new chat: what the Mac is asked for",
    RunFolder.main.body(in: git) == ["runIn": "checkout", "checkout": "/w/atlas/atlas-main"]
      && RunFolder.worktree("/w/atlas/zeta").body(in: git) == ["runIn": "checkout", "checkout": "/w/atlas/zeta"]
      && RunFolder.project.body(in: git) == ["runIn": "project"] && RunFolder.root.body(in: nil) == ["runIn": "root"])

  let chats: [Agent] = decode(
    #"[{"id":"1","status":"idle","cwd":"/w/atlas/zeta/src","lastActive":50},{"id":"2","status":"idle","cwd":"/w/atlas/zeta","lastActive":20},{"id":"3","status":"idle","cwd":"/w/atlas/alpha/inner","lastActive":90},{"id":"4","status":"idle","cwd":"/w/atlas/zeta-2","lastActive":99},{"id":"5","status":"idle"}]"#)
  let trees = Worktree.list(git, chats: chats)
  check(
    "new chat: worktrees by when a chat last ran in them, then by name; the main copy is not among them",
    trees.map(\.checkout.name) == ["inner", "zeta", "alpha"] && trees.map(\.lastUsed) == [90, 50, nil], trees.map(\.checkout.name).joined(separator: " "))
  check("new chat: a worktree is found by its name or branch", trees.filter { $0.matches("FIX b") }.map(\.checkout.name) == ["alpha"] && trees.filter { $0.matches("nope") }.isEmpty)

  let space: Space = decode(
    #"{"id":"n","title":"N","accounts":{"claude":{"id":"n","loggedIn":true,"email":"dev@n.example","orgName":"N","label":"N"},"qwen":{"loggedIn":false,"signIn":"terminal","label":"qwen3"}}}"#)
  let known: [Space.Account] = decode(
    #"[{"id":"default","agent":"claude","loggedIn":true,"email":"me@home.example","label":"me@home.example"},{"id":"n","agent":"claude"},{"id":"codex","agent":"codex","loggedIn":true},{"id":"x","agent":"claude","problem":"not_installed"}]"#)
  let own = space.accounts!.claude!
  check(
    "new chat: the Space's account first, then the machine's others of that agent",
    space.accounts(of: "claude", known: known).map(\.id) == ["n", "default"] && space.accounts(of: "claude", known: []).map(\.id) == ["n"]
      && space.accounts(of: "codex", known: known).isEmpty && own.who == "dev@n.example" && own.detail == "N" && known[0].detail == nil
      && space.accounts!.qwen!.who == "qwen3" && space.accounts!.qwen!.isSignedOut && !known[1].isSignedOut)
  let hub: Space = decode(#"{"id":"r~abc","title":"R","machine":"abc","accounts":{"claude":{"id":"default"}}}"#)
  let old: Space = decode(#"{"id":"o","title":"O","accounts":{"claude":{"email":"a@b.example","loggedIn":true}}}"#)
  check(
    "new chat: only the Space's account on a hub's other machine and on a Mac that names no ids",
    hub.accounts(of: "claude", known: known).map(\.id) == ["default"] && old.accounts(of: "claude", known: known).count == 1)
}
