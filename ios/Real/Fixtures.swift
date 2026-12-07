#if DEBUG
  import Foundation
  import RealKit

  /// The `?fixtures=1` world of the web app (Northwind, Research, Personal) for screenshots and design work: launch with
  /// `-RealFixtures YES`. Debug builds only; nothing talks to a Mac.
  enum Fixtures {
    static var enabled: Bool { UserDefaults.standard.bool(forKey: "RealFixtures") }
    /// `-RealOpen <chat id>`: start in that chat.
    static var open: String? { UserDefaults.standard.string(forKey: "RealOpen") }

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
        [{"id":"a1","name":"atlas-passkeys","spaceId":"northwind","projectId":"atlas","status":"needs_input","agentKind":"claude",
          "lastActive":\(ago(2)),"lastPrompt":"Add passkey sign-in to the admin console, keep password login as a fallback"},
         {"id":"a2","name":"billing-retries","spaceId":"northwind","projectId":"billing","status":"working","agentKind":"claude",
          "lastActive":\(ago(0.2)),"lastPrompt":"Retry failed invoices with exponential backoff and a dead-letter queue"},
         {"id":"a3","name":"atlas-tests","spaceId":"northwind","projectId":"atlas","status":"idle","agentKind":"codex",
          "lastActive":\(ago(48)),"lastPrompt":"Make the flaky session-expiry test deterministic"},
         {"id":"a4","name":"eval-harness","spaceId":"research","projectId":"evals","status":"idle","agentKind":"claude",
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
  }
#endif
