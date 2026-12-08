#if DEBUG
  import Foundation
  import RealKit
  import UIKit

  /// The `?fixtures=1` world of the web app (Northwind, Research, Personal) for screenshots and design work: launch with
  /// `-RealFixtures YES`. Debug builds only; nothing talks to a Mac.
  enum Fixtures {
    static var enabled: Bool { UserDefaults.standard.bool(forKey: "RealFixtures") }
    /// `-RealOpen <chat id>`: start in that chat.
    static var open: String? { UserDefaults.standard.string(forKey: "RealOpen") }
    /// `-RealRoute space:<id> | journal:all | journal:<space id> | note:<id> | note:new`: start on that screen.
    static var route: String? { UserDefaults.standard.string(forKey: "RealRoute") }
    /// `-RealDraft /`: the opened chat starts with this in its composer, focused (the "/" list). The view is
    /// `-chatMode chat | terminal` (the remembered choice).
    static var draft: String? { UserDefaults.standard.string(forKey: "RealDraft") }
    /// `-RealTermKeys YES`: the fixture terminal takes the keyboard (its key bar).
    static var termKeys: Bool { UserDefaults.standard.bool(forKey: "RealTermKeys") }
    /// `-RealTermScroll N`: once the terminal shows something, N mouse-wheel ticks as a swipe sends them (up > 0).
    static var termScroll: Int { UserDefaults.standard.integer(forKey: "RealTermScroll") }

    static let pairing = Pairing(
      base: URL(string: "https://real-relay.example")!, hostId: "F1xtur3sH0st1d00000000", key: Data(count: 32), token: "fixture",
      mac: "MacBook Pro")

    private static func decode<T: Decodable>(_ json: String) -> T { try! JSONDecoder().decode(T.self, from: Data(json.utf8)) }
    private static let now = Date().timeIntervalSince1970 * 1000
    private static func ago(_ minutes: Double) -> Int { Int(now - minutes * 60_000) }

    static var spaces: [Space] {
      decode(
        """
        [{"id":"northwind","title":"Northwind","projects":[{"id":"atlas","title":"atlas"},{"id":"billing","title":"billing"}]},
         {"id":"research","title":"Research","projects":[{"id":"evals","title":"evals"}]},
         {"id":"personal","title":"Personal","projects":[{"id":"site","title":"site"}]}]
        """)
    }

    static var agents: [Agent] {
      decode(
        """
        [{"id":"a1","name":"atlas-passkeys","spaceId":"northwind","projectId":"atlas","status":"needs_input","agentKind":"claude","attachable":true,
          "lastActive":\(ago(2)),"lastPrompt":"Add passkey sign-in to the admin console, keep password login as a fallback"},
         {"id":"a2","name":"billing-retries","spaceId":"northwind","projectId":"billing","status":"working","agentKind":"claude","attachable":true,
          "lastActive":\(ago(0.2)),"lastPrompt":"Retry failed invoices with exponential backoff and a dead-letter queue"},
         {"id":"a3","name":"atlas-tests","spaceId":"northwind","projectId":"atlas","status":"idle","agentKind":"codex","attachable":true,
          "lastActive":\(ago(48)),"lastPrompt":"Make the flaky session-expiry test deterministic"},
         {"id":"a4","name":"eval-harness","spaceId":"research","projectId":"evals","status":"idle","agentKind":"claude","attachable":true,
          "lastActive":\(ago(190)),"lastPrompt":"Compare the three retrieval setups on the held-out questions"},
         {"id":"a5","name":"reading-notes","spaceId":"research","projectId":null,"status":"dormant","agentKind":"claude",
          "lastActive":\(ago(1500)),"lastPrompt":"Summarize the two papers on long-context evaluation"},
         {"id":"a6","name":"site-redesign","spaceId":"personal","projectId":"site","status":"dormant","agentKind":"claude",
          "lastActive":\(ago(4300)),"lastPrompt":"Make the landing page lighter and faster"}]
        """)
    }

    static func messages(_ agentId: String) -> [ChatMessage] {
      guard agentId == "a1" || agentId == "a2" else {
        return decode(
          """
          [{"id":"m1","role":"user","ts":\(ago(60)),"text":"\(agents.first { $0.id == agentId }?.lastPrompt ?? "Hello")"},
           {"id":"m2","role":"assistant","ts":\(ago(59)),"text":"Done. The change is on its branch, the checks pass."}]
          """)
      }
      return decode(
        """
        [{"id":"m1","role":"user","ts":\(ago(9)),"text":"Add passkey sign-in to the admin console, keep password login as a fallback"},
         {"id":"m2","role":"assistant","ts":\(ago(8)),"text":"I’ll look at how sign-in works today, then add **WebAuthn** next to it."},
         {"id":"m3","role":"tool","ts":\(ago(8)),"tool":{"name":"Grep","title":"signIn|session in admin/","status":"ok"}},
         {"id":"m4","role":"tool","ts":\(ago(8)),"tool":{"name":"Read","title":"admin/auth/session.ts","status":"ok"}},
         {"id":"m5","role":"tool","ts":\(ago(7)),"tool":{"name":"Read","title":"admin/auth/password.ts","status":"ok"}},
         {"id":"m6","role":"assistant","ts":\(ago(6)),"text":"Here is the plan:\\n\\n1. Add a `passkeys` table keyed by user and credential id\\n2. Register and verify with `@simplewebauthn/server`\\n3. Show **Sign in with a passkey** above the password form\\n\\n```ts\\nconst options = await generateAuthenticationOptions({ rpID, userVerification: 'preferred' })\\n```\\n\\nOne thing to decide first."},
         {"id":"m7","role":"question","ts":\(ago(2)),"question":{"header":"Recovery","text":"What should happen when someone loses their only passkey?","multiSelect":false,
           "options":[{"label":"Fall back to password","description":"Keep the password login for everyone"},
                      {"label":"Email a one-time link","description":"Recovery link valid for 15 minutes"},
                      {"label":"Ask an admin","description":"An admin resets the account by hand"}]}}]
        """)
    }

    private static func day(_ days: Double, _ hour: Double = 9) -> Double { now - days * 86_400_000 + hour * 60_000 }

    static var notes: [Note] {
      let page: NotesPage = decode(
        """
        {"notes":[
         {"id":"n1","title":"Passkeys: open questions","text":"- recovery when the only passkey is lost\\n- one passkey per device or synced ones\\n- what the admin sees in the audit log","createdAt":\(day(0.05)),"spaceId":"northwind","projectId":"atlas","placedBy":"auto"},
         {"id":"n2","title":"Whiteboard after the design review","text":"Router → tools → ranking. Keep the ranking step separate so it can be tested on its own.","createdAt":\(day(1)),"spaceId":"northwind","projectId":"atlas","placedBy":"user",
          "attachments":[{"name":"board-1.jpg","kind":"image"},{"name":"board-2.jpg","kind":"image"},{"name":"board-3.jpg","kind":"image"}]},
         {"id":"n3","title":"","text":"Invoices that fail twice should land in the dead-letter queue with the reason, not only the status code.","createdAt":\(day(2)),"spaceId":"northwind","projectId":"billing","placedBy":"user",
          "attachments":[{"name":"voice-billing.m4a","kind":"audio"}]},
         {"id":"n4","title":"Eval idea","text":"Score answers by whether they cite the passage, not only by the final answer.","createdAt":\(day(3)),"spaceId":"research","projectId":"evals","placedBy":"auto"},
         {"id":"n5","title":"Reading list","text":"1. Long-context evaluation survey\\n2. Retrieval with small models","createdAt":\(day(9)),"spaceId":"research","projectId":null,"placedBy":"user"},
         {"id":"n6","title":"Landing page","text":"Lighter hero, one screenshot, the install command right under it.","createdAt":\(day(16)),"spaceId":"personal","projectId":"site","placedBy":"user",
          "attachments":[{"name":"sketch.jpg","kind":"image"}]},
         {"id":"n7","title":"","text":"Ask about the offsite dates","createdAt":\(day(40)),"spaceId":null,"projectId":null},
         {"id":"n8","title":"Retro notes","text":"What went well: fewer flaky tests. What to change: smaller pull requests.","createdAt":\(day(75)),"spaceId":"northwind","projectId":null,"placedBy":"user"}
        ],"total":8}
        """)
      return page.notes
    }

    /// What "/" lists in a fixture chat: a few of the agent's own commands, a custom command, skills, a plugin's.
    static let commands: [SlashCommand] = [
      SlashCommand(name: "release-notes", description: "Draft release notes from the merged pull requests", kind: "command", source: "project", args: "[since-tag]"),
      SlashCommand(name: "frontend-design", description: "Distinctive, production-grade interfaces", kind: "skill", source: "user"),
      SlashCommand(name: "pr-review:review", description: "Review the open pull request for bugs", kind: "skill", source: "pr-review"),
      SlashCommand(name: "compact", description: "Clear the conversation but keep a summary in context", kind: "builtin", args: "[instructions]"),
      SlashCommand(name: "context", description: "Show what fills the context window", kind: "builtin"),
      SlashCommand(name: "model", description: "Choose the model", kind: "builtin"),
      SlashCommand(name: "review", description: "Review a pull request", kind: "builtin"),
      SlashCommand(name: "usage", description: "Show plan usage limits", kind: "builtin"),
    ]

    /// A fixture chat's terminal screen, drawn for `cols` columns (ANSI, the theme's 16 colors).
    static func terminal(_ agentId: String, cols: Int) -> String {
      let w = max(cols, 24)
      let (dim, off, green, cyan, bold) = ("\u{1B}[90m", "\u{1B}[0m", "\u{1B}[32m", "\u{1B}[36m", "\u{1B}[1m")
      func box(_ lines: [String], plain: [String]) -> [String] {
        let inner = w - 4
        let body = zip(lines, plain).map { line, p in "\(dim)│\(off) \(line)\(String(repeating: " ", count: max(0, inner - p.count))) \(dim)│\(off)" }
        return ["\(dim)╭\(String(repeating: "─", count: w - 2))╮\(off)"] + body + ["\(dim)╰\(String(repeating: "─", count: w - 2))╯\(off)"]
      }
      let agent = agents.first { $0.id == agentId }
      var out = ["", "\(dim)> \(agent?.lastPrompt ?? "Hello")\(off)", ""]
      if agentId == "a1" {
        out += [
          "\(bold)⏺\(off) I’ll look at how sign-in works today, then add WebAuthn next to it.", "",
          "\(green)⏺\(off) \(bold)Search\(off)(signIn|session in admin/)", "  \(dim)⎿\(off)  Found 6 files", "",
          "\(green)⏺\(off) \(bold)Read\(off)(admin/auth/session.ts)", "  \(dim)⎿\(off)  Read 142 lines", "",
          "\(bold)⏺\(off) Here is the plan:", "  1. A passkeys table keyed by user and credential id",
          "  2. Register and verify with @simplewebauthn/server", "  3. Sign in with a passkey above the password form", "",
        ]
        let q = ["Recovery", "Someone loses their only passkey:", "❯ 1. Fall back to password", "  2. Email a one-time link", "  3. Ask an admin"]
        let shown = ["\(bold)Recovery\(off)", q[1], "\(cyan)\(q[2])\(off)", q[3], q[4]]
        out += box(shown, plain: q.map { String($0.prefix(w - 4)) })
        out += ["\(dim)  Enter to select · ↑/↓ to move · Esc to cancel\(off)"]
      } else {
        out += ["\(bold)⏺\(off) Done. The change is on its branch, the checks pass.", ""]
        out += box([">"], plain: [">"])
        out += ["\(dim)  ? for shortcuts\(off)"]
      }
      return "\u{1B}[2J\u{1B}[H" + out.joined(separator: "\r\n")
    }

    /// A soft gradient picture for a fixture photo.
    static func image(_ name: String) -> Data? {
      guard name.hasSuffix(".jpg") else { return nil }
      let palettes: [[UIColor]] = [[.systemTeal, .systemIndigo], [.systemOrange, .systemPink], [.systemMint, .systemBlue], [.systemPurple, .systemTeal]]
      let colors = palettes[name.utf8.reduce(0) { $0 + Int($1) } % palettes.count]
      let size = CGSize(width: 600, height: 450)
      let image = UIGraphicsImageRenderer(size: size).image { ctx in
        let g = CGGradient(colorsSpace: nil, colors: colors.map(\.cgColor) as CFArray, locations: [0, 1])!
        ctx.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
        UIColor.white.withAlphaComponent(0.85).setStroke()
        for i in 0..<4 {
          let path = UIBezierPath(roundedRect: CGRect(x: 60 + i * 130, y: 150 + (i % 2) * 60, width: 100, height: 70), cornerRadius: 12)
          path.lineWidth = 4
          path.stroke()
        }
      }
      return image.jpegData(compressionQuality: 0.8)
    }
  }
#endif
