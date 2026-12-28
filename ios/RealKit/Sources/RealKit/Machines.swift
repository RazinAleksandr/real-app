// Several machines on one phone (SPEC.md "Several machines"): each paired Real (a Mac, a server, a Coder workspace) has
// its own relay session; their chats and Spaces show in one list. The first machine keeps its ids as they are; the
// others' ids get "~" and the first 8 characters of the machine's hostId, the same form a Mac hub gives the machines
// it reaches, so a chat has one id however the phone gets to it. `RealAPI` with a suffix takes it off on the way to the
// machine and puts it on what comes back.
import Foundation

public enum MachineId {
  /// "~" + the first 8 characters of a machine's hostId.
  public static func suffix(_ hostId: String) -> String { "~" + String(hostId.prefix(8)) }

  /// The machine part of an id ("abcd1234" of "chat~abcd1234"), or nil for an id of the first machine.
  public static func machine(of id: String) -> String? {
    guard let i = id.lastIndex(of: "~") else { return nil }
    let m = id[id.index(after: i)...]
    return m.isEmpty ? nil : String(m)
  }

  public static func add(_ id: String?, _ suffix: String?) -> String? {
    guard let id, let suffix, !id.isEmpty else { return id }
    return id + suffix
  }

  public static func strip(_ id: String, _ suffix: String?) -> String {
    guard let suffix, id.hasSuffix(suffix) else { return id }
    return String(id.dropLast(suffix.count))
  }
}

extension Agent {
  /// This chat as the phone lists it when it comes from a machine with this suffix: every id field gets the suffix.
  public func onMachine(_ suffix: String?) -> Agent {
    guard let suffix else { return self }
    return rewritten { a in
      for k in ["id", "spaceId", "branchOf", "parent"] { a[k] = MachineId.add(a[k] as? String, suffix) }
    }
  }
}

extension Agent {
  /// The chat as its machine lists it (the suffix off again).
  public func offMachine(_ suffix: String?) -> Agent {
    guard let suffix else { return self }
    return rewritten { a in
      for k in ["id", "spaceId", "branchOf", "parent"] { if let v = a[k] as? String { a[k] = MachineId.strip(v, suffix) } }
    }
  }
}

extension Space {
  public func onMachine(_ suffix: String?) -> Space {
    guard let suffix else { return self }
    return rewritten { $0["id"] = MachineId.add($0["id"] as? String, suffix) }
  }
}

extension Encodable where Self: Decodable {
  /// A copy with some JSON fields changed: the API types are read-only structs with many fields.
  fileprivate func rewritten(_ change: (inout [String: Any]) -> Void) -> Self {
    guard let data = try? JSONEncoder().encode(self), var obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { return self }
    change(&obj)
    guard let out = try? JSONSerialization.data(withJSONObject: obj), let copy = try? JSONDecoder().decode(Self.self, from: out) else { return self }
    return copy
  }
}

/// The phone's lists from all machines: machine by machine, in the order they were paired. A chat or Space a hub
/// passes on (`machine` set) is left out when the phone reaches that machine itself: the direct one is the same chat.
public enum MachineMerge {
  public static func agents(_ lists: [(suffix: String?, agents: [Agent])]) -> [Agent] {
    let direct = Set(lists.compactMap { $0.suffix.map { String($0.dropFirst()) } })
    return lists.flatMap { l in l.agents.filter { $0.machine == nil || !direct.contains($0.machine!) }.map { $0.onMachine(l.suffix) } }
  }

  public static func spaces(_ lists: [(suffix: String?, spaces: [Space])]) -> [Space] {
    let direct = Set(lists.compactMap { $0.suffix.map { String($0.dropFirst()) } })
    return lists.flatMap { l in l.spaces.filter { $0.machine == nil || !direct.contains($0.machine!) }.map { $0.onMachine(l.suffix) } }
  }
}

// MARK: the proactive layer

extension Moment {
  public func onMachine(_ suffix: String?) -> Moment {
    guard let suffix else { return self }
    return rewritten { m in
      for k in ["spaceId", "agentId"] { if let id = m[k] as? String { m[k] = MachineId.add(id, suffix) } }
    }
  }
}

extension MomentPlan {
  public func onMachine(_ suffix: String?) -> MomentPlan {
    MomentPlan(
      action: action, agentId: MachineId.add(agentId, suffix), spaceId: MachineId.add(spaceId, suffix) ?? spaceId, projectId: projectId, draft: draft, name: name)
  }
}

extension Proactive {
  public func onMachine(_ suffix: String?) -> Proactive { suffix == nil ? self : placed { _ in suffix } }

  /// The picture with the suffix of each Space's machine on every id (a moment's own id is unique as it is).
  public func placed(_ suffix: (String) -> String?) -> Proactive {
    func space(_ id: String) -> String { MachineId.add(id, suffix(id)) ?? id }
    func keys<V>(_ d: [String: V]) -> [String: V] { Dictionary(uniqueKeysWithValues: d.map { (space($0.key), $0.value) }) }
    var p = self
    p.spaces = keys(spaces)
    p.projects = projects.map { d in
      Dictionary(uniqueKeysWithValues: d.map { key, level in  // "space/project"
        guard let i = key.firstIndex(of: "/") else { return (key, level) }
        return (space(String(key[..<i])) + key[i...], level)
      })
    }
    p.muted = muted.map(keys)
    p.today = today.map { .init(spaces: keys($0.spaces)) }
    p.looking = looking?.map(space)
    p.moments = moments.map { $0.onMachine(suffix($0.spaceId)) }
    return p
  }
}

extension MachineMerge {
  /// One picture from every machine that has the layer; nil when none has. Quiet hours are each machine's own: the
  /// picture has them only when they are the same everywhere.
  public static func proactive(_ lists: [(suffix: String?, picture: Proactive?)]) -> Proactive? {
    let all = lists.compactMap { $0.picture?.onMachine($0.suffix) }
    guard var out = all.first else { return nil }
    for p in all.dropFirst() {
      out.spaces.merge(p.spaces) { a, _ in a }
      out.projects = (out.projects ?? [:]).merging(p.projects ?? [:]) { a, _ in a }
      out.muted = (out.muted ?? [:]).merging(p.muted ?? [:]) { a, _ in a }
      out.today = .init(spaces: (out.today?.spaces ?? [:]).merging(p.today?.spaces ?? [:]) { a, _ in a })
      out.looking = (out.looking ?? []) + (p.looking ?? [])
      out.moments += p.moments
      if p.quiet != out.quiet { out.quiet = nil }
    }
    return out
  }
}
