// The parts of the server's data model (SPEC.md) the native shell uses. Decoding is lenient: a missing optional
// field or one malformed list entry never drops the whole response.
import Foundation

struct Health: Decodable, Sendable {
    struct Features: Decodable, Sendable { let journalActions: Bool; let sessionSearch: Bool }
    let ok: Bool
    let version: String?
    /// The features on hold that the server has on (config.json "features").
    let features: Features?
}

struct Space: Decodable, Sendable, Identifiable, Equatable {
    struct Windows: Decodable, Sendable, Equatable {
        /// One window of the Space as the sidebar lists it; `desktop` is 1, 2, … within the Space.
        struct Item: Decodable, Sendable, Equatable {
            let desktop: Int
            let kind: String
            let title: String
            let wid: Int?
            /// Open now; nil from an older server.
            var open: Bool?
        }

        let chromeWindows: Int
        let vscodeOpen: Bool
        let savedAt: String?
        /// Open windows of the Space (nil from an older server).
        let windowCount: Int?
        /// "desktops" while Real.app shows the Space on its own desktops, else "single".
        let mode: String
        /// Desktop numbers the saved windows are on, e.g. [1, 2, 3]; empty for an older snapshot.
        let desktops: [Int]
        /// The desktop the user was on last (open: now), 1-based.
        let here: Int?
        let list: [Item]

        init(chromeWindows: Int, vscodeOpen: Bool, savedAt: String?, windowCount: Int? = nil, mode: String = "single",
             desktops: [Int] = [], here: Int? = nil, list: [Item] = []) {
            self.chromeWindows = chromeWindows
            self.vscodeOpen = vscodeOpen
            self.savedAt = savedAt
            self.windowCount = windowCount
            self.mode = mode
            self.desktops = desktops
            self.here = here
            self.list = list
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            chromeWindows = (try? c.decodeIfPresent(Int.self, forKey: .chromeWindows)) ?? 0
            vscodeOpen = (try? c.decodeIfPresent(Bool.self, forKey: .vscodeOpen)) ?? false
            savedAt = try? c.decodeIfPresent(String.self, forKey: .savedAt)
            windowCount = try? c.decodeIfPresent(Int.self, forKey: .windowCount)
            mode = (try? c.decodeIfPresent(String.self, forKey: .mode)) ?? "single"
            desktops = (try? c.decodeIfPresent([Int].self, forKey: .desktops)) ?? []
            here = try? c.decodeIfPresent(Int.self, forKey: .here)
            list = ((try? c.decodeIfPresent([Lossy<Item>].self, forKey: .list)) ?? []).compactMap(\.value)
        }

        private enum CodingKeys: String, CodingKey { case chromeWindows, vscodeOpen, savedAt, windowCount, mode, desktops, here, list }
    }

    let id: String
    let title: String
    let windows: Windows?
    let savedAt: String?
    /// The server's catch-all Space ("other") for agents outside every root.
    let isVirtual: Bool
    /// The Space's folder, on its machine.
    let root: String?
    /// The short id of the machine the Space is on, nil for this Mac's own (a connected server's Spaces are listed
    /// too). Its windows are not on this Mac, so it has no Enter or Close.
    let machine: String?

    init(id: String, title: String, windows: Windows?, savedAt: String?, isVirtual: Bool = false,
         root: String? = nil, machine: String? = nil) {
        self.id = id
        self.title = title
        self.windows = windows
        self.savedAt = savedAt
        self.isVirtual = isVirtual
        self.root = root
        self.machine = machine
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? id
        windows = try? c.decodeIfPresent(Windows.self, forKey: .windows)
        savedAt = try? c.decodeIfPresent(String.self, forKey: .savedAt)
        isVirtual = (try? c.decodeIfPresent(Bool.self, forKey: .isVirtual)) ?? false
        root = try? c.decodeIfPresent(String.self, forKey: .root)
        machine = try? c.decodeIfPresent(String.self, forKey: .machine)
    }

    private enum CodingKeys: String, CodingKey {
        case id, title, windows, savedAt, root, machine
        case isVirtual = "virtual"
    }

    var isRemote: Bool { machine != nil }

    var hasOpenWindows: Bool {
        guard let windows else { return false }
        return (windows.windowCount ?? 0) > 0 || windows.chromeWindows > 0 || windows.vscodeOpen
    }

    var lastSaved: Date? { ISODate.parse(savedAt ?? windows?.savedAt) }
}

/// Another machine this server is connected to (`GET /api/machines`); its Spaces carry its `short` id.
struct Machine: Decodable, Sendable, Equatable {
    let short: String
    let name: String
    /// online, connecting, offline or failed ("removed there").
    let status: String

    init(short: String, name: String, status: String) {
        self.short = short
        self.name = name
        self.status = status
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        short = try c.decode(String.self, forKey: .short)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? short
        status = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? "offline"
    }

    private enum CodingKeys: String, CodingKey { case short, name, status }
}

struct Agent: Decodable, Sendable, Identifiable, Equatable {
    enum Status: String, Sendable {
        case working
        case needsInput = "needs_input"
        case idle
        case failed
        case liveElsewhere = "live_elsewhere"
        case dormant
        case unknown
    }

    let id: String
    let name: String
    let spaceId: String?
    let status: Status
    let archived: Bool

    init(id: String, name: String, spaceId: String?, status: Status, archived: Bool = false) {
        self.id = id
        self.name = name
        self.spaceId = spaceId
        self.status = status
        self.archived = archived
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? String(id.prefix(8))
        spaceId = try? c.decodeIfPresent(String.self, forKey: .spaceId)
        let raw = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? ""
        status = Status(rawValue: raw) ?? .unknown
        archived = (try? c.decodeIfPresent(Bool.self, forKey: .archived)) ?? false
    }

    private enum CodingKeys: String, CodingKey { case id, name, spaceId, status, archived }
}

/// A `notify` frame from /ws/events: an agent went working → needs input, or working → done.
struct AgentNotice: Decodable, Sendable, Equatable {
    enum Kind: String, Decodable, Sendable {
        case needsInput = "needs_input"
        case done
    }

    let agentId: String
    let kind: Kind
    let name: String
    let prompt: String?
    let reply: String?
    /// How long the agent worked before this event (sent by the server; nil from older servers).
    let workedMs: Double?

    init(agentId: String, kind: Kind, name: String, prompt: String? = nil, reply: String? = nil, workedMs: Double? = nil) {
        self.agentId = agentId
        self.kind = kind
        self.name = name
        self.prompt = prompt
        self.reply = reply
        self.workedMs = workedMs
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        agentId = try c.decode(String.self, forKey: .agentId)
        kind = try c.decode(Kind.self, forKey: .kind)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? String(agentId.prefix(8))
        prompt = try? c.decodeIfPresent(String.self, forKey: .prompt)
        reply = try? c.decodeIfPresent(String.self, forKey: .reply)
        workedMs = try? c.decodeIfPresent(Double.self, forKey: .workedMs)
    }

    private enum CodingKeys: String, CodingKey { case agentId, kind, name, prompt, reply, workedMs }
}

/// A frame from /ws/events.
/// A moment of the proactive layer that its level lets interrupt: a notification whose click opens the moment's
/// chat with its card (the page asks the server where it is). `why` is the line under the title.
struct SuggestionNotice: Decodable, Sendable, Equatable {
    let id: String
    let title: String
    let why: String?
}

enum ServerEvent: Sendable, Equatable {
    case agents([Agent])
    case notify(AgentNotice)
    /// A note's reminder came.
    case reminder(NoteReminder)
    /// A note changed (its reminder may be done): its id and whether its reminder is still due.
    case note(id: String, due: Bool)
    case suggestion(SuggestionNotice)

    /// Decodes one frame; nil for unknown frame types or malformed JSON.
    static func decode(_ data: Data) -> ServerEvent? {
        struct Envelope: Decodable { let type: String }
        struct AgentsFrame: Decodable { let agents: [Lossy<Agent>] }
        struct ReminderFrame: Decodable { let note: NoteReminder }
        struct NoteFrame: Decodable {
            struct Note: Decodable { let id: String; let remindAt: Double?; let reminded: Double? }
            let note: Note?
            let id: String?
        }
        struct SuggestionFrame: Decodable { let suggestion: SuggestionNotice }
        let decoder = JSONDecoder()
        guard let envelope = try? decoder.decode(Envelope.self, from: data) else { return nil }
        switch envelope.type {
        case "agents":
            return (try? decoder.decode(AgentsFrame.self, from: data)).map { .agents($0.agents.compactMap(\.value)) }
        case "notify":
            return (try? decoder.decode(AgentNotice.self, from: data)).map { .notify($0) }
        case "reminder":
            return (try? decoder.decode(ReminderFrame.self, from: data)).map { .reminder($0.note) }
        case "note":
            guard let frame = try? decoder.decode(NoteFrame.self, from: data), let id = frame.note?.id ?? frame.id else { return nil }
            let due = frame.note.map { $0.remindAt != nil && $0.remindAt == $0.reminded } ?? false
            return .note(id: id, due: due)
        case "suggestion":
            return (try? decoder.decode(SuggestionFrame.self, from: data)).map { .suggestion($0.suggestion) }
        default:
            return nil
        }
    }
}

/// Decodes an element of a list, or nil when that one element is malformed.
struct Lossy<Value: Decodable>: Decodable {
    let value: Value?
    init(from decoder: Decoder) throws { value = try? Value(from: decoder) }
}

enum ISODate {
    /// Parses ISO 8601 timestamps as the server and ctx write them, with or without fractional seconds.
    static func parse(_ string: String?) -> Date? {
        guard let string, !string.isEmpty else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: string) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: string)
    }
}

enum RelativeTime {
    /// "just now", "12s ago", "5m ago", "3h ago", "2d ago".
    static func ago(_ date: Date, now: Date = Date()) -> String {
        let seconds = max(0, Int(now.timeIntervalSince(date)))
        switch seconds {
        case ..<5: return "just now"
        case ..<60: return "\(seconds)s ago"
        case ..<3600: return "\(seconds / 60)m ago"
        case ..<86_400: return "\(seconds / 3600)h ago"
        default: return "\(seconds / 86_400)d ago"
        }
    }
}
