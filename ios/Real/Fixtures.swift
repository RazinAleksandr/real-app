import Foundation
import RealKit
import UIKit
import UserNotifications

/// The `?fixtures=1` world of the web app (Northwind, Research, Personal): the demo ("Try the Demo" on the pairing
/// screen, for people and App Review without a Mac) and the screenshots. Nothing in it talks to a Mac.
enum Fixtures {
  #if DEBUG
    /// `-RealFixtures YES`: start in the demo (screenshots and design work).
    static var enabled: Bool { UserDefaults.standard.bool(forKey: "RealFixtures") }
    /// `-RealOpen <chat id>`: start in that chat.
    static var open: String? { UserDefaults.standard.string(forKey: "RealOpen") }
    /// `-RealRoute space:<id> | journal:all | journal:<space id> | note:<id> | note:new`: start on that screen.
    static var route: String? { UserDefaults.standard.string(forKey: "RealRoute") }
    /// `-RealDraft /`: the opened chat starts with this in its composer, focused (the "/" list). The view is
    /// `-chatMode chat | terminal` (the remembered choice).
    static var draft: String? { UserDefaults.standard.string(forKey: "RealDraft") }
    /// `-RealChatPhotos N`: the opened chat's composer starts with N of the demo photos.
    static var chatPhotos: Int { UserDefaults.standard.integer(forKey: "RealChatPhotos") }
    /// `-RealChatFile <name>`: and a file of that name after them.
    static var chatFile: String? { UserDefaults.standard.string(forKey: "RealChatFile") }
    /// `-RealChatNotes '(id,id)'`: and these Journal notes, as cards.
    static var chatNotes: [String] { UserDefaults.standard.stringArray(forKey: "RealChatNotes") ?? [] }
    /// `-RealAuto <seconds>`: then the opened chat answers its open question with option `-RealAutoAnswer N`, or
    /// sends its draft (the app preview's taps, ios/AppStore/preview.mjs).
    static var autoAfter: Double? { UserDefaults.standard.object(forKey: "RealAuto") == nil ? nil : UserDefaults.standard.double(forKey: "RealAuto") }
    static var autoAnswer: Int { UserDefaults.standard.integer(forKey: "RealAutoAnswer") }
    /// `-RealNewSpace <name>`: the home starts with New Space open, that name typed; `-RealNewProject <name>`: the
    /// Space of `-RealRoute space:<id>` starts with New project open, that name typed. `-RealCreate YES` then taps Create.
    static var newSpace: String? { UserDefaults.standard.string(forKey: "RealNewSpace") }
    static var newProject: String? { UserDefaults.standard.string(forKey: "RealNewProject") }
    static var create: Bool { UserDefaults.standard.bool(forKey: "RealCreate") }
    /// `-RealNewChat <space id>`: the home starts with New chat open in that Space (`-RealCreate YES` taps Start).
    static var newChat: String? { UserDefaults.standard.string(forKey: "RealNewChat") }
    /// `-RealNewChatPick place | agent | folder`: New chat starts with that list open; `-RealGone YES`: a worktree picked
    /// in it was removed on the Mac.
    static var newChatPick: String? { UserDefaults.standard.string(forKey: "RealNewChatPick") }
    static var gone: Bool { UserDefaults.standard.bool(forKey: "RealGone") }
    /// `-RealUntrusted YES`: the demo's agents haven't trusted the folders yet: Start asks Trust and Start first.
    static var untrusted: Bool { UserDefaults.standard.bool(forKey: "RealUntrusted") }
    /// `-RealBottom YES`: the home and a Space open scrolled to their end (screenshots of what is below).
    static var bottom: Bool { UserDefaults.standard.bool(forKey: "RealBottom") }
    /// `-RealShowOlder YES | NO`: a Space opens with its Older section open or folded (and remembers that).
    static var showOlder: Bool { UserDefaults.standard.bool(forKey: "RealShowOlder") }
    /// `-RealSearch <text>`: a Space opens with this typed in its Find a project field.
    static var search: String? { UserDefaults.standard.string(forKey: "RealSearch") }
    /// `-RealManyProjects YES`: Personal has 34 projects more (36 in all), Cyrillic and long names among them, and General chats, Cyrillic and long names among them.
    static var manyProjects: Bool { UserDefaults.standard.bool(forKey: "RealManyProjects") }
    /// `-RealSwitcher YES`: the opened chat starts with its switcher open (`-recentChats '(a3,a2)'` seeds Recent).
    static var switcher: Bool { UserDefaults.standard.bool(forKey: "RealSwitcher") }
    /// `-RealBranch YES`: the opened chat starts with Branch… asked (its name field).
    static var branch: Bool { UserDefaults.standard.bool(forKey: "RealBranch") }
    /// `-RealTermKeys YES`: the fixture terminal takes the keyboard (its key bar).
    static var termKeys: Bool { UserDefaults.standard.bool(forKey: "RealTermKeys") }
    /// `-RealTermScroll N`: once the terminal shows something, N mouse-wheel ticks as a swipe sends them (up > 0).
    static var termScroll: Int { UserDefaults.standard.integer(forKey: "RealTermScroll") }
    /// `-RealOpenFile <text>`: the chat opened with -RealOpen shows that link's file (`docs/streaming.md`).
    static var openFile: String? { UserDefaults.standard.string(forKey: "RealOpenFile") }
    /// `-RealTour tour | map | list`: getting started at the tour's first step, at its Map step, or in the list.
    static var tour: String? { UserDefaults.standard.string(forKey: "RealTour") }
    /// `-RealFixtureMachines YES`: the demo with three machines (Research on "homelab", Personal on an offline one).
    static var machines: Bool { UserDefaults.standard.bool(forKey: "RealFixtureMachines") }
    /// `-RealProactive on | off | quiet | paused | looking | away | none`: the proactive layer with moments waiting (as
    /// without it), off in every Space, with nothing waiting, in its quiet hours, looking now, the Mac away, or a Mac
    /// without the layer (no orb).
    static var proactiveState: String? { UserDefaults.standard.string(forKey: "RealProactive") }
    /// `-RealOrb YES`: the home starts with the orb's sheet open.
    static var orb: Bool { UserDefaults.standard.bool(forKey: "RealOrb") }
    /// `-RealPush <chat id> | idea`: a notification about that chat's moment (or about an idea) was tapped.
    static var push: String? { UserDefaults.standard.string(forKey: "RealPush") }
    /// `-RealNotify <chat id> | reminder`: a real notification comes in 6 seconds, about that chat or as a note's
    /// reminder, to be tapped in the system's own banner (RealUITests).
    static func notify() async {
      guard let what = UserDefaults.standard.string(forKey: "RealNotify") else { return }
      await JournalReminders.askToNotify()
      let content: UNMutableNotificationContent
      if what == "reminder" {
        content = JournalReminders.content(NoteReminder(noteId: "tap-test", title: "Tap me", text: "", due: 0))
      } else {
        content = UNMutableNotificationContent()
        (content.title, content.userInfo) = ("Tap me", ["agentId": what, "kind": "needs_input"])
      }
      try? await UNUserNotificationCenter.current().add(
        UNNotificationRequest(identifier: "tap-test", content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 6, repeats: false)))
    }
  #endif

  static let pairing = Pairing(
    base: URL(string: "https://real-relay.example")!, hostId: "F1xtur3sH0st1d00000000", key: Data(count: 32), token: "fixture",
    mac: "MacBook Pro")

  private static func decode<T: Decodable>(_ json: String) -> T { try! JSONDecoder().decode(T.self, from: Data(json.utf8)) }
  /// `-RealWorld <folder>`: Spaces, chats, notes and their files from JSON there, in place of the fixture world: to see
  /// a screen with more, less or longer data than the fixtures have.
  private static var world: URL? {
    #if DEBUG
      UserDefaults.standard.string(forKey: "RealWorld").map { URL(filePath: $0, directoryHint: .isDirectory) }
    #else
      nil
    #endif
  }
  private static func fromWorld<T: Decodable>(_ name: String) -> T? {
    guard let w = world, let d = try? Data(contentsOf: w.appending(path: name + ".json")) else { return nil }
    return try! JSONDecoder().decode(T.self, from: d)
  }
  private static var now: Double { Date().timeIntervalSince1970 * 1000 }
  private static func ago(_ minutes: Double) -> Int { Int(now - minutes * 60_000) }

  static var spaces: [Space] {
    if let w: [Space] = fromWorld("spaces") { return w }
    return decode(
      """
      [{"id":"northwind","title":"Northwind","closed":false,"root":"~/work/northwind","accounts":{"claude":{"id":"northwind","agent":"claude","loggedIn":true,"email":"dev@northwind.example","orgName":"Northwind","label":"Northwind"},
        "codex":{"id":"codex","agent":"codex","loggedIn":true,"email":"dev@northwind.example","plan":"team","label":"dev@northwind.example"},"antigravity":{"id":"antigravity","loggedIn":true,"email":"dev@personal.example"},
        "qwen":{"loggedIn":true,"signIn":"terminal","label":"qwen3-coder-plus"},"kimi":{"loggedIn":false,"signIn":"terminal"},"opencode":{"loggedIn":true,"signIn":"terminal","label":"opencode/big-pickle"}},
        "projects":[{"id":"atlas","title":"atlas","path":"/Users/dev/work/northwind/atlas","checkouts":[
          {"path":"/Users/dev/work/northwind/atlas/atlas-main","branch":"main","main":true},
          {"path":"/Users/dev/work/northwind/atlas/atlas-passkeys","branch":"feat/passkeys"},
          {"path":"/Users/dev/work/northwind/atlas/atlas-streaming","branch":"fix/stream-flush"}]},{"id":"billing","title":"billing"},{"id":"design-system","title":"design-system"},{"id":"docs","title":"docs"}]},
       {"id":"research","title":"Research","closed":false,"root":"~/work/fabrikam","projects":[{"id":"evals","title":"evals"},{"id":"proposals","title":"proposals"}]},
       {"id":"personal","title":"Personal","closed":false,"root":"~/work/projects","projects":[{"id":"site","title":"site"},{"id":"dotfiles","title":"dotfiles"}\(manyProjectsJSON)]}]
      """)
  }

  /// The demo computer's accounts (`GET /api/accounts`): a second one of Claude Code and one that is signed out.
  static var accounts: [Space.Account] {
    if let w: [Space.Account] = fromWorld("accounts") { return w }
    return decode(
      """
      [{"id":"northwind","agent":"claude","loggedIn":true,"email":"dev@northwind.example","orgName":"Northwind","label":"Northwind"},
       {"id":"default","agent":"claude","loggedIn":true,"email":"dev@personal.example","label":"dev@personal.example"},
       {"id":"fabrikam","agent":"claude","loggedIn":false,"label":"fabrikam"},
       {"id":"codex","agent":"codex","loggedIn":true,"email":"dev@northwind.example","plan":"team","label":"dev@northwind.example"}]
      """)
  }

  static let permissions: ChatPermissions = decode(
    """
    {"mode":"auto","agents":{"claude":{"modes":["ask","auto","full"],"mode":"auto"},"codex":{"modes":["ask","auto","full"],"mode":"auto"},
     "antigravity":{"modes":["ask","auto","full"],"mode":"auto"},"qwen":{"modes":["ask","auto","full"],"mode":"auto"},
     "kimi":{"modes":["ask","auto","full"],"mode":"auto"},"opencode":{"modes":[],"mode":null}}}
    """)

  /// -RealManyProjects: the projects, and their chats (name, status, minutes ago, prompt); some have none.
  private static let many: [(String, [(String, String, Double, String)])] = [
    ("дача-ремонт", [("смета-крыши", "working", 0.5, "Посчитай смету на крышу: металлочерепица, 120 м², с доставкой")]),
    ("рецепты", [("меню-на-неделю", "needs_input", 4, "Составь меню на неделю без глютена, список покупок отдельно")]),
    ("photo-archive-2019-2024-family-and-travel-full-resolution", [("dedupe-photos", "idle", 95, "Find duplicate photos by content, keep the largest file")]),
    ("заметки-по-книгам-и-статьям-за-прошлый-год", [("конспект-глав", "dormant", 25000, "Сделай конспект глав 3–7 и выпиши цитаты")]),
    ("home-lab", [("proxmox-backups", "idle", 400, "Nightly backups of the VMs to the NAS, keep 14 days"), ("dns-ad-block", "dormant", 9000, "Set up ad blocking on the home DNS")]),
    ("bike-trip-planner", [("route-gpx", "dormant", 26000, "Merge the three GPX tracks and mark the water stops")]),
    ("learning-swift", [("swiftui-lists", "dormant", 26000, "Explain List vs LazyVStack with an example")]),
    ("тренировки", [("план-на-май", "dormant", 31000, "План тренировок на май: три раза в неделю, бег и турник")]),
    ("budget", [("csv-import", "dormant", 52000, "Import the bank CSV and sort spending by category")]),
    ("garden", []),
    ("old-blog", [("migrate-posts", "dormant", 160000, "Move the old posts to Markdown with their images")]),
    ("курсы-английского", [("слова-unit-5", "dormant", 23000, "Сделай карточки для слов из unit 5")]),
    ("resume", [("resume-update", "dormant", 40000, "Shorten the resume to one page")]),
    ("wedding-site", []),
    ("advent-of-code", [("day-12", "dormant", 90000, "Day 12 part two runs too slow, find a better approach")]),
    ("raspberry-pi-weather-station", [("sensor-logging", "dormant", 70000, "Log the sensor every minute to SQLite")]),
    ("translations", []),
    ("music-playlists", [("sort-by-bpm", "dormant", 21500, "Sort the running playlist by BPM")]),
    ("tax-2025", [("receipts", "dormant", 24000, "Collect the receipts from the mail into one folder")]),
    ("квартира-переезд-и-ремонт-кухни", [("кухня-замеры", "dormant", 30000, "Сведи замеры кухни в одну таблицу и проверь, влезет ли посудомойка")]),
    ("newsletter", []),
    ("chess-engine", [("perft-tests", "dormant", 120000, "Add perft tests for the move generator")]),
    ("scanner-scripts", []),
    ("vacation-2026", [("маршрут", "idle", 600, "Маршрут на 10 дней: Тбилиси, Казбеги, Батуми")]),
    ("ипотека-рефинансирование", [("сравнение-ставок", "dormant", 36000, "Сравни три предложения по рефинансированию, посчитай переплату")]),
    ("kids-school-schedule", []),
    ("car-maintenance-log", [("oil-change", "dormant", 48000, "Remind me of the service intervals from the manual")]),
    ("подарки-на-новый-год", [("список-идей", "dormant", 27000, "Идеи подарков для родителей до 10 000 ₽")]),
    ("podcast-notes", [("episode-42", "dormant", 64000, "Pull the timestamps and links from episode 42")]),
    ("keyboard-firmware-qmk-custom-layout-split", [("layer-3", "dormant", 33000, "Move the arrows to layer 3 on the home row")]),
    ("налоговый-вычет-за-лечение-и-обучение", [("документы", "dormant", 44000, "Какие документы нужны для вычета за лечение зубов")]),
    ("smart-home", [("zigbee-sensors", "dormant", 29000, "Pair the new Zigbee door sensors")]),
    ("reading-list", []),
    ("languages-duolingo-export", [("export-words", "dormant", 100000, "Export the learned words to Anki")]),
  ]

  /// -RealManyProjects: Personal's chats outside its projects (General).
  private static let manyGeneral: [(String, String, Double, String)] = [
    ("быстрые-вопросы", "working", 1, "Переведи письмо арендодателю на английский, вежливо"),
    ("покупки", "dormant", 3000, "Сравни два пылесоса по шуму и цене"),
  ]

  private static func json(_ s: String) -> String {
    String(data: try! JSONSerialization.data(withJSONObject: s, options: .fragmentsAllowed), encoding: .utf8)!
  }

  private static var manyProjectsJSON: String {
    guard UserDefaults.standard.bool(forKey: "RealManyProjects") else { return "" }
    return many.enumerated().map { i, p in #",{"id":"m\#(i)","title":\#(json(p.0))}"# }.joined()
  }

  private static var manyChatsJSON: String {
    guard UserDefaults.standard.bool(forKey: "RealManyProjects") else { return "" }
    return many.enumerated().flatMap { i, p in
      p.1.enumerated().map { j, c in
        #",{"id":"m\#(i)-\#(j)","name":\#(json(c.0)),"spaceId":"personal","projectId":"m\#(i)","status":"\#(c.1)","agentKind":"claude","attachable":true,"lastActive":\#(ago(c.2)),"lastPrompt":\#(json(c.3))}"#
      }
    }.joined() + manyGeneral.enumerated().map { j, c in
      #",{"id":"mg-\#(j)","name":\#(json(c.0)),"spaceId":"personal","projectId":null,"status":"\#(c.1)","agentKind":"claude","attachable":true,"lastActive":\#(ago(c.2)),"lastPrompt":\#(json(c.3))}"#
    }.joined()
  }

  /// The proactive layer, as the web's fixture world: Northwind on High, Research on Light, Personal off; a fix left
  /// on a failing check, a check by hand the user owes, the next step after finished work, an idea, one for later and
  /// one answered.
  static var proactive: Proactive? {
    let full: Proactive = decode(
      """
      {"spaces":{"northwind":"high","research":"light"},"projects":{},"muted":{},"quiet":{"from":22,"to":9},"looking":[],
       "today":{"spaces":{"northwind":{"looks":6,"costUsd":0.021},"research":{"looks":2,"costUsd":0.006}}},
       "moments":[
        {"id":"mo1","kind":"unfinished","spaceId":"northwind","projectId":"billing","agentId":"a12","action":"send","status":"shown","createdAt":\(ago(50)),"shownAt":\(ago(50)),
         "title":"Finish the CI-only currency test fix","why":"The agent found the cause 5 hours ago and stopped; the test still fails.","evidence":"The currency test still fails on CI; I have not changed the formatter yet.",
         "draft":"Make the currency formatter use the invoice’s locale, not the machine’s, then run the whole suite. Stop before pushing."},
        {"id":"mo2","kind":"owed","spaceId":"northwind","projectId":"atlas","agentId":"a8","action":"draft","status":"shown","createdAt":\(ago(35)),"shownAt":\(ago(35)),
         "title":"Check the stream fix on a slow connection","why":"The agent finished the fix and asked for a check by hand; no answer since.","evidence":"Before and after on a slow connection",
         "draft":"Checked the stream on a slow connection: …"},
        {"id":"mo3","kind":"next_step","spaceId":"northwind","projectId":"atlas","agentId":"a3","action":"send","status":"shown","createdAt":\(ago(20)),"shownAt":\(ago(20)),
         "title":"Run the session-expiry test fifty times","why":"It passes now, but it used to fail once in a dozen runs.","evidence":"The session-expiry test now passes.",
         "draft":"Run the session-expiry test fifty times with random order and tell me how many runs failed."},
        {"id":"mo4","kind":"idea","spaceId":"northwind","projectId":"atlas","agentId":null,"action":"new_chat","status":"shown","createdAt":\(ago(12)),"shownAt":\(ago(12)),
         "title":"Measure the cold start of atlas","why":"Two chats this week guessed at the start time; none measured it.","evidence":"probably the cold start again",
         "draft":"Measure the cold start of atlas on a clean build and tell me where the time goes. Do not change code yet."},
        {"id":"mo5","kind":"unfinished","spaceId":"northwind","projectId":"atlas","agentId":"a10","action":"send","status":"snoozed","createdAt":\(ago(200)),"shownAt":\(ago(200)),"snoozedUntil":\(ago(-120)),
         "title":"Pick up the rate limits again","why":"The limits stopped before the friendly message.","evidence":"with a friendly message","draft":"Pick up the rate limits where they stopped."},
        {"id":"mo6","kind":"unfinished","spaceId":"research","projectId":"evals","agentId":"a4","action":"send","status":"accepted","answer":"sent","createdAt":\(ago(1560)),"shownAt":\(ago(1560)),"answeredAt":\(ago(1500)),
         "title":"Rerun the evals with the old prompt","why":"The drop was all in multi-tool questions.","evidence":"the drop is all in multi-tool questions","draft":"Rerun the eval suite with the old system prompt."}]}
      """)
    #if DEBUG
      if world != nil { return nil }  // the moments are about the fixture world's chats
      var p = full
      switch proactiveState {
      case "none": return nil
      case "off": (p.spaces, p.moments) = ([:], [])
      case "quiet": (p.moments, p.quiet) = ([], nil)
      case "paused":
        let h = Calendar.current.component(.hour, from: .now)
        (p.moments, p.quiet) = ([], .init(from: h, to: (h + 11) % 24))
      case "looking": p.looking = ["northwind"]
      default: break
      }
      return p
    #else
      return full
    #endif
  }

  /// The first messages of the chats started in the demo, by id.
  nonisolated(unsafe) static var started: [String: String] = [:]

  static var agents: [Agent] {
    if let w: [Agent] = fromWorld("agents") { return w }
    #if DEBUG
      if let t = teamChats { return t }
    #endif
    return decode(
      """
      [{"id":"a1","name":"atlas-passkeys","cwd":"/Users/dev/work/northwind/atlas/atlas-passkeys","spaceId":"northwind","projectId":"atlas","status":"needs_input","agentKind":"claude","attachable":true,
        "lastActive":\(ago(2)),"lastPrompt":"Add passkey sign-in to the admin console, keep password login as a fallback"},
       {"id":"a2","name":"billing-retries","spaceId":"northwind","projectId":"billing","status":"working","agentKind":"claude","attachable":true,
        "lastActive":\(ago(0.2)),"lastPrompt":"Retry failed invoices with exponential backoff and a dead-letter queue"},
       {"id":"a3","name":"atlas-tests","spaceId":"northwind","projectId":"atlas","status":"idle","agentKind":"codex","attachable":true,
        "lastActive":\(ago(48)),"lastPrompt":"Make the **session-expiry** test deterministic","lastReply":"The `session-expiry` test now passes."},
       {"id":"a4","name":"eval-harness","spaceId":"research","projectId":"evals","status":"idle","agentKind":"claude","attachable":true,
        "lastActive":\(ago(190)),"lastPrompt":"Compare the three retrieval setups on the held-out questions"},
       {"id":"a5","name":"reading-notes","spaceId":"research","projectId":null,"status":"dormant","agentKind":"claude",
        "lastActive":\(ago(1500)),"lastPrompt":"Summarize the two papers on long-context evaluation"},
       {"id":"a6","name":"site-redesign","spaceId":"personal","projectId":"site","status":"dormant","agentKind":"claude",
        "lastActive":\(ago(4300)),"lastPrompt":"Make the landing page lighter and faster"},
       {"id":"a7","name":"atlas-release-notes","spaceId":"northwind","projectId":"atlas","status":"dormant","agentKind":"claude","pinned":true,
        "lastActive":\(ago(4400)),"lastPrompt":"Draft the release notes for atlas 1.8 from the merged pull requests"},
       {"id":"a8","name":"atlas-streaming","cwd":"/Users/dev/work/northwind/atlas/atlas-streaming","spaceId":"northwind","projectId":"atlas","status":"idle","agentKind":"claude","attachable":true,
        "branchOf":"a1","branchedAt":\(ago(59.5)),"lastActive":\(ago(180)),"lastPrompt":"Fix the stream dropping its last token on slow connections"},
       {"id":"a9","name":"atlas-i18n","spaceId":"northwind","projectId":"atlas","status":"dormant","agentKind":"claude",
        "lastActive":\(ago(7300)),"lastPrompt":"Answer in the user’s language; check the Japanese prompts"},
       {"id":"a10","name":"atlas-rate-limits","spaceId":"northwind","projectId":"atlas","status":"dormant","agentKind":"claude",
        "lastActive":\(ago(11600)),"lastPrompt":"Per-user rate limits with a friendly message"},
       {"id":"a11","name":"billing-export","spaceId":"northwind","projectId":"billing","status":"live_elsewhere","agentKind":"claude",
        "lastActive":\(ago(12)),"lastPrompt":"Export the current ledger view to CSV"},
       {"id":"a12","name":"billing-flaky-test","spaceId":"northwind","projectId":"billing","status":"failed","agentKind":"claude","attachable":true,
        "lastActive":\(ago(300)),"lastPrompt":"Find out why the currency test fails on CI only"},
       {"id":"a13","name":"weekly-notes","spaceId":"northwind","projectId":null,"status":"idle","agentKind":"claude","attachable":false,
        "branchOf":"a-deleted","branchedAt":\(ago(59.5)),"lastActive":\(ago(1560)),"lastPrompt":"Summarize this week: merged pull requests, incidents, decisions"},
       {"id":"a14","name":"eval-report","spaceId":"research","projectId":"evals","status":"working","agentKind":"claude","attachable":true,
        "lastActive":\(ago(9)),"lastPrompt":"Write the weekly comparison of the retrieval setups"},
       {"id":"a16","name":"eval-questions","spaceId":"research","projectId":"evals","status":"needs_input","agentKind":"claude","attachable":true,
        "lastActive":\(ago(6)),"lastPrompt":"Write 40 held-out questions for the retrieval evals"},
       {"id":"a17","name":"atlas-old-spike","spaceId":"northwind","projectId":"atlas","status":"dormant","agentKind":"claude","archived":true,
        "lastActive":\(ago(17300)),"lastPrompt":"Spike: streaming tool calls over SSE"},
       {"id":"a18","name":"docs-search-draft","spaceId":"northwind","projectId":"docs","status":"dormant","agentKind":"codex","archived":true,
        "lastActive":\(ago(23000)),"lastPrompt":"Draft a search page for the docs"},
       {"id":"o1","name":"acme-api-auth","spaceId":"other","cwd":"/Users/dev/work/acme/api","status":"dormant","agentKind":"claude",
        "lastActive":\(ago(16000)),"lastPrompt":"Add API keys with scopes to the admin endpoints"},
       {"id":"o2","name":"acme-web-forms","spaceId":"other","cwd":"/Users/dev/work/acme/web","status":"dormant","agentKind":"claude",
        "lastActive":\(ago(17500)),"lastPrompt":"Validate the signup form on the client too"},
       {"id":"o3","name":"scratch-script","spaceId":"other","cwd":"/Users/dev/scratch","status":"dormant","agentKind":"claude",
        "lastActive":\(ago(21000)),"lastPrompt":"A script that renames the photos by date"},
       {"id":"a15","name":"zsh-startup","spaceId":"personal","projectId":"dotfiles","status":"idle","agentKind":"codex","attachable":true,
        "lastActive":\(ago(1200)),"lastPrompt":"Speed up zsh startup, it takes 900 ms"}\(manyChatsJSON)]
      """)
  }

  static func messages(_ agentId: String) -> [ChatMessage] {
    // a chat started in the demo (AppModel.createChat): its prompt, and what a paired Mac would do
    if agentId.hasPrefix("new-") {
      let first = started[agentId].map { [ChatMessage.demo("user", $0)] } ?? []
      return first + [.demo("assistant", "This is the demo, so no agent runs. On a paired Mac this chat starts in its folder with your first message, and you follow it here.")]
    }
    if agentId == "a8" {
      return [
        message("m1", "user", ago(181), agents.first { $0.id == agentId }?.lastPrompt ?? ""),
        message("m2", "assistant", ago(180), streamingReply),
      ]
    }
    guard agentId == "a1" || agentId == "a2" else {
      return decode(
        """
        [{"id":"m1","role":"user","ts":\(ago(60)),"text":"\(agents.first { $0.id == agentId }?.lastPrompt ?? "Hello")"},
         {"id":"m2","role":"assistant","ts":\(ago(59)),"text":"\(lastReply(agentId))"}]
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

  private static func message(_ id: String, _ role: String, _ ts: Int, _ text: String) -> ChatMessage {
    try! JSONDecoder().decode(ChatMessage.self, from: JSONSerialization.data(withJSONObject: ["id": id, "role": role, "ts": ts, "text": text]))
  }

  // MARK: file links (atlas-streaming)

  /// The end of the demo's other chats, in Chat and in Terminal; a moment's words (above) go by it.
  private static func lastReply(_ agentId: String) -> String {
    switch agentId {
    case "a3": "The session-expiry test now passes. It depended on the clock; it has its own now."
    case "a12": "I can reproduce it: the CI machine formats 1.234,50 where the test expects 1,234.50. The currency test still fails on CI; I have not changed the formatter yet."
    default: "Done. The change is on its branch, the checks pass."
    }
  }
  static let streamingReply = """
    Found it: the reader closed the stream before the last chunk was flushed. The fix is in `src/stream/flush.ts:42`, \
    with a test in test/stream.test.ts.

    - How it works now: docs/streaming.md
    - Before and after on a slow connection: traces/slow-3g.png and reports/latency.pdf
    - The other readers in src/stream/ are unchanged; src/stream/legacy.ts was already gone.
    """
  private static let atlas = "/Users/dev/work/northwind/atlas/"
  private static let atlasFiles = ["src/stream/flush.ts", "test/stream.test.ts", "docs/streaming.md", "traces/slow-3g.png", "reports/latency.pdf"]

  /// What a paired Mac would say about these texts in the demo's chats: the files above, and src/stream/ a folder.
  static func fileLinks(_ texts: [String]) -> [FileLink] {
    texts.compactMap { text in
      let m = text.firstMatch(of: #/^(.*?)(?::(\d+))?(?::(\d+))?$/#)
      let file = m.map { String($0.1) } ?? text
      if file == "src/stream" || file == "src/stream/" { return FileLink(text: text, path: atlas + "src/stream", space: true, dir: true) }
      guard atlasFiles.contains(file) else { return nil }
      return FileLink(text: text, path: atlas + file, line: m?.2.flatMap { Int($0) }, col: m?.3.flatMap { Int($0) }, space: true)
    }
  }

  /// A demo file as the Mac would send it.
  static func file(_ path: String) -> (type: String, data: Data)? {
    switch path.replacingOccurrences(of: atlas, with: "") {
    case "docs/streaming.md": ("text/plain; charset=utf-8", Data(streamingDoc.utf8))
    case "src/stream/flush.ts": ("text/plain; charset=utf-8", Data(flushSource.utf8))
    case "test/stream.test.ts": ("text/plain; charset=utf-8", Data(streamTest.utf8))
    case "traces/slow-3g.png": ("image/png", latencyChart().pngData() ?? Data())
    case "reports/latency.pdf": ("application/pdf", latencyReport())
    default: nil
    }
  }

  private static let streamingDoc = """
    # Streaming replies

    The server sends a reply as it is written, one chunk at a time, over a single HTTP response.

    ## How a reply ends

    1. The model's last token arrives and goes into the **write buffer**
    2. `flush()` sends what the buffer holds
    3. Only then does the reader close the stream

    Before the fix, step 3 could run before step 2 on a slow connection, so the last token was lost.

    ## Settings

    | Setting | Default | What it does |
    |---|---|---|
    | `chunkSize` | 512 | Bytes per chunk |
    | `flushAfter` | 50 ms | Longest wait before a partial chunk goes out |

    > Keep `flushAfter` short: a reply that stalls looks broken to the user.

    ```ts
    await reader.flush()
    reader.close()
    ```
    """

  private static let streamTest = """
    import { describe, expect, it } from 'vitest'
    import { slowSocket } from './helpers/sockets'
    import { streamReply } from '../src/stream/flush'

    describe('streamReply', () => {
      it('keeps the last token on a slow connection', async () => {
        const socket = slowSocket({ bytesPerSecond: 400 })
        await streamReply(socket, ['Hello', ', ', 'world', '.'])
        expect(socket.received()).toBe('Hello, world.')
      })
    })
    """

  private static let flushSource: String = {
    var lines = [
      "// Streaming a reply: chunks go out as the model writes them; the stream ends only after the last one is sent.",
      "import type { Socket } from './socket'",
      "",
      "export interface StreamOptions {",
      "  chunkSize: number",
      "  flushAfter: number",
      "}",
      "",
      "const defaults: StreamOptions = { chunkSize: 512, flushAfter: 50 }",
      "",
      "export class ReplyWriter {",
      "  private buffer: string[] = []",
      "  private size = 0",
      "  private timer: ReturnType<typeof setTimeout> | null = null",
      "",
      "  constructor(private socket: Socket, private options: StreamOptions = defaults) {}",
      "",
      "  write(token: string) {",
      "    this.buffer.push(token)",
      "    this.size += token.length",
      "    if (this.size >= this.options.chunkSize) return this.flush()",
      "    this.timer ??= setTimeout(() => this.flush(), this.options.flushAfter)",
      "  }",
      "",
      "  async flush() {",
      "    if (this.timer) clearTimeout(this.timer)",
      "    this.timer = null",
      "    if (!this.buffer.length) return",
      "    const chunk = this.buffer.join('')",
      "    this.buffer = []",
      "    this.size = 0",
      "    await this.socket.send(chunk)",
      "  }",
      "",
      "  // The reply is over: what is still buffered goes out first, then the stream ends.",
      "  async end() {",
    ]
    lines += [
      "    // A slow socket used to be closed here while the last chunk was still waiting in the buffer.",
      "    if (this.socket.closed) return",
      "    await this.socket.drain()",
      "    // Now the buffer, and only then the end of the stream.",
      "",
      "    await this.flush()",
      "    await this.socket.close()",
      "  }",
      "}",
      "",
      "export async function streamReply(socket: Socket, tokens: Iterable<string>, options?: StreamOptions) {",
      "  const writer = new ReplyWriter(socket, options)",
      "  for (const t of tokens) writer.write(t)",
      "  await writer.end()",
      "}",
    ]
    return lines.joined(separator: "\n")
  }()

  /// Time to the last token on a slow connection, before and after the fix.
  private static func latencyChart() -> UIImage {
    let size = CGSize(width: 1200, height: 760)
    return UIGraphicsImageRenderer(size: size).image { ctx in
      UIColor.white.setFill()
      ctx.fill(CGRect(origin: .zero, size: size))
      let title: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 40, weight: .semibold), .foregroundColor: UIColor.black]
      let label: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 26), .foregroundColor: UIColor.darkGray]
      ("Last token received, slow 3G (s)" as NSString).draw(at: CGPoint(x: 70, y: 50), withAttributes: title)
      let base: CGFloat = 640
      UIColor(white: 0.85, alpha: 1).setStroke()
      for i in 0...4 {
        let y = base - CGFloat(i) * 110
        let line = UIBezierPath()
        line.move(to: CGPoint(x: 120, y: y))
        line.addLine(to: CGPoint(x: 1130, y: y))
        line.lineWidth = 2
        line.stroke()
        ("\(i)" as NSString).draw(at: CGPoint(x: 80, y: y - 16), withAttributes: label)
      }
      let runs: [(String, CGFloat, CGFloat)] = [("Run 1", 3.6, 1.1), ("Run 2", 2.9, 1.0), ("Run 3", 4.1, 1.2), ("Run 4", 3.3, 1.0)]
      for (i, r) in runs.enumerated() {
        let x = 170 + CGFloat(i) * 240
        UIColor(white: 0.62, alpha: 1).setFill()
        UIBezierPath(roundedRect: CGRect(x: x, y: base - r.1 * 110, width: 70, height: r.1 * 110), cornerRadius: 6).fill()
        UIColor(red: 0.2, green: 0.47, blue: 0.85, alpha: 1).setFill()
        UIBezierPath(roundedRect: CGRect(x: x + 80, y: base - r.2 * 110, width: 70, height: r.2 * 110), cornerRadius: 6).fill()
        (r.0 as NSString).draw(at: CGPoint(x: x + 30, y: base + 18), withAttributes: label)
      }
      UIColor(white: 0.62, alpha: 1).setFill()
      UIBezierPath(rect: CGRect(x: 760, y: 130, width: 26, height: 26)).fill()
      ("Before" as NSString).draw(at: CGPoint(x: 800, y: 126), withAttributes: label)
      UIColor(red: 0.2, green: 0.47, blue: 0.85, alpha: 1).setFill()
      UIBezierPath(rect: CGRect(x: 920, y: 130, width: 26, height: 26)).fill()
      ("After" as NSString).draw(at: CGPoint(x: 960, y: 126), withAttributes: label)
    }
  }

  /// A one-page report: the numbers behind the chart.
  private static func latencyReport() -> Data {
    let page = CGRect(x: 0, y: 0, width: 612, height: 792)
    return UIGraphicsPDFRenderer(bounds: page).pdfData { ctx in
      ctx.beginPage()
      let h1: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 24, weight: .bold)]
      let body: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 13), .foregroundColor: UIColor.darkGray]
      let mono: [NSAttributedString.Key: Any] = [.font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular)]
      ("Streaming latency on slow connections" as NSString).draw(at: CGPoint(x: 56, y: 64), withAttributes: h1)
      ("atlas 1.8 · four runs on a throttled connection (400 B/s)" as NSString).draw(at: CGPoint(x: 56, y: 100), withAttributes: body)
      let rows = ["Run   Before   After   Last token kept", "1     3.6 s    1.1 s   yes", "2     2.9 s    1.0 s   yes", "3     4.1 s    1.2 s   yes", "4     3.3 s    1.0 s   yes"]
      for (i, r) in rows.enumerated() { (r as NSString).draw(at: CGPoint(x: 56, y: 150 + CGFloat(i) * 22), withAttributes: mono) }
      let text = "Before the fix the reader closed the stream as soon as the model finished, so on a slow connection the last chunk was still in the write buffer and never arrived. Now the writer drains the socket and flushes the buffer before it closes the stream. The time to the last token fell by about two thirds, and no run lost a token."
      (text as NSString).draw(in: CGRect(x: 56, y: 290, width: 500, height: 200), withAttributes: body)
    }
  }

  private static func day(_ days: Double, _ hour: Double = 9) -> Double { now - days * 86_400_000 + hour * 60_000 }

  /// The demo's transcription of a new recording: three ideas, as the Mac finds them; a blank note is offered to split
  /// it (its first idea would fill it), one with words keeps them.
  @MainActor static func transcribe(id: String, name: String, store: JournalStore) {
    setVoice(id: id, name: name, store: store) { v in
      v = Note.Voice(
        stage: nil, provider: "Codex Voice", status: "ready",
        passages: [
          Note.Passage(start: 0, end: 4, text: "Rerun the evals with the old system prompt before deciding."),
          Note.Passage(start: 4, end: 9, text: "Ask the lab which node has 24 GB for the streaming vocoder."),
          Note.Passage(start: 9, end: 13, text: "Attach the latency report to the weekly notes."),
        ],
        title: "Evals, the vocoder node and the weekly notes",
        entries: [
          Note.VoiceEntry(id: id, title: "Rerun the evals first", topic: "Evals", text: "Rerun the evals with the old system prompt before deciding.", first: 0, last: 0, files: []),
          Note.VoiceEntry(id: UUID().uuidString, title: "Which node has 24 GB", topic: "Vocoder", text: "Ask the lab which node has 24 GB for the streaming vocoder.", first: 1, last: 1, files: []),
          Note.VoiceEntry(id: UUID().uuidString, title: "Latency report for the weekly notes", topic: "Weekly", text: "Attach the latency report to the weekly notes.", first: 2, last: 2, files: [], projectFiles: ["reports/latency-report.pdf"]),
        ],
        kept: nil, error: nil)
    }
  }

  /// Changes a recording's transcription in the demo.
  @MainActor static func setVoice(id: String, name: String, store: JournalStore, _ change: (inout Note.Voice) -> Void) {
    guard var note = store.note(id), var files = note.attachments, let i = files.firstIndex(where: { $0.name == name }) else { return }
    var v = files[i].voice ?? Note.Voice(status: "queued")
    change(&v)
    files[i].voice = v
    note.attachments = files
    store.apply(note: note, deletedId: nil)
  }

  /// Split in the demo: a note for each chosen idea with its part of the recording; the idea with the note's id fills it.
  @MainActor static func split(_ ideas: [Note.VoiceEntry], file: Note.Attachment, note: Note, store: JournalStore) {
    guard var parent = store.note(note.id), let passages = file.voice?.passages else { return }
    for idea in ideas {
      let part = passages[idea.first...idea.last]
      if idea.id == note.id {
        (parent.title, parent.text, parent.topic) = (idea.title, idea.text, idea.topic)
        continue
      }
      var clip = Note.Attachment(name: "excerpt.m4a", kind: "audio")
      clip.excerpt = true
      var child = Note(id: idea.id, title: idea.title, text: idea.text, createdAt: Date.now.timeIntervalSince1970 * 1000, spaceId: note.spaceId,
        projectId: note.projectId, attachments: [clip])
      child.topic = idea.topic
      if let paths = idea.projectFiles, !paths.isEmpty { child.suggestedFiles = Note.SuggestedFiles(paths: paths) }
      child.recording = Note.Recording(noteId: note.id, name: file.name, quote: part.map(\.text).joined(separator: " "), start: passages[idea.first].start, end: passages[idea.last].end)
      store.apply(note: child, deletedId: nil)
    }
    if var files = parent.attachments, let i = files.firstIndex(where: { $0.name == file.name }), var v = files[i].voice {
      v.kept = true
      v.entries = v.entries?.map { e in
        var e = e
        if ideas.contains(where: { $0.id == e.id }) { e.saved = true }
        return e
      }
      files[i].voice = v
      parent.attachments = files
    }
    store.apply(note: parent, deletedId: nil)
  }

  /// Keep One Note in the demo: a blank note takes the headline and every idea's words.
  @MainActor static func keepOne(file: Note.Attachment, note: Note, store: JournalStore) {
    guard var parent = store.note(note.id), let v = file.voice else { return }
    if (parent.title ?? "").isEmpty && (parent.text ?? "").isEmpty {
      parent.title = v.title ?? v.entries?.first?.title
      parent.text = (v.entries ?? []).map(\.text).joined(separator: "\n\n")
    }
    store.apply(note: parent, deletedId: nil)
    setVoice(id: note.id, name: file.name, store: store) { $0.kept = true }
  }

  /// Tomorrow at 9 AM, as Remind Me → Tomorrow sets it.
  private static var tomorrow9: Int {
    Int((Calendar.current.date(byAdding: DateComponents(day: 1, hour: 9), to: Calendar.current.startOfDay(for: .now)) ?? .now).timeIntervalSince1970 * 1000)
  }

  static var notes: [Note] {
    if let w: NotesPage = fromWorld("notes") { return w.notes }
    let page: NotesPage = decode(
      """
      {"notes":[
       {"id":"n10","title":"","text":"","createdAt":\(ago(20)),"spaceId":"northwind","projectId":"atlas","placedBy":"auto",
        "attachments":[{"name":"voice-memo.m4a","kind":"audio","voice":{"status":"ready","provider":"Codex Voice","title":"Evals, the vocoder node and the weekly notes",
         "passages":[{"start":0,"end":4,"text":"Rerun the evals with the old system prompt before deciding."},{"start":4,"end":9,"text":"Ask the lab which node has 24 GB for the streaming vocoder."},{"start":9,"end":13,"text":"Attach the latency report to the weekly notes."}],
         "entries":[{"id":"n10","first":0,"last":0,"title":"Rerun the evals first","topic":"Evals","text":"Rerun the evals with the old system prompt before deciding.","files":[]},
          {"id":"memo-vocoder","first":1,"last":1,"title":"Which node has 24 GB","topic":"Vocoder","text":"Ask the lab which node has 24 GB for the streaming vocoder.","files":[]},
          {"id":"memo-weekly","first":2,"last":2,"title":"Latency report for the weekly notes","topic":"Weekly","text":"Attach the latency report to the weekly notes.","files":[],"projectFiles":["reports/latency-report.pdf"]}]}}]},
       {"id":"n9","title":"Ask about the burst limit","text":"Check with billing whether 50 requests a second is per key or per account.","createdAt":\(ago(180)),"spaceId":"northwind","projectId":"atlas","placedBy":"user",
        "source":{"agentId":"a10","role":"assistant","quote":"The limiter allows 50 requests a second per key; bursts above that get 429 with Retry-After."},
        "remindAt":\(ago(40)),"reminded":\(ago(40))},
       {"id":"n1","title":"Passkeys: open questions","text":"- recovery when the only passkey is lost\\n- one passkey per device or synced ones\\n- what the admin sees in the audit log","createdAt":\(day(0.05)),"spaceId":"northwind","projectId":"atlas","placedBy":"auto",
        "remindAt":\(tomorrow9),"work":{"agentId":"a1","at":\(ago(5))}},
       {"id":"n2","title":"Whiteboard after the design review","text":"Router → tools → ranking. Keep the ranking step separate so it can be tested on its own.","createdAt":\(day(1)),"spaceId":"northwind","projectId":"atlas","placedBy":"user",
        "attachments":[{"name":"board-1.jpg","kind":"image"},{"name":"board-2.jpg","kind":"image"},{"name":"board-3.jpg","kind":"image"}]},
       {"id":"n3","title":"","text":"Invoices that fail twice should land in the dead-letter queue with the reason, not only the status code.","createdAt":\(day(2)),"spaceId":"northwind","projectId":"billing","placedBy":"user",
        "attachments":[{"name":"voice-billing.m4a","kind":"audio","voice":{"status":"ready","passages":[{"start":0,"end":3,"text":"Check the invoice PDF."},{"start":4,"end":6,"text":"Schedule the team call."}],"entries":[{"id":"topic-invoice","first":0,"last":0,"title":"Check invoice","topic":"Billing","text":"Review the latest invoice.","files":[],"projectFiles":["reports/invoice.pdf"]},{"id":"topic-call","first":1,"last":1,"title":"Arrange a call","topic":"Planning","text":"Schedule the team call.","files":[],"projectFiles":[]}]}}]},
       {"id":"n4","title":"Eval idea","text":"Score answers by whether they cite the passage, not only by the final answer.","createdAt":\(day(3)),"spaceId":"research","projectId":"evals","placedBy":"auto"},
       {"id":"n5","title":"Reading list","text":"1. Long-context evaluation survey\\n2. Retrieval with small models","createdAt":\(day(9)),"spaceId":"research","projectId":null,"placedBy":"user"},
       {"id":"n6","title":"Landing page","text":"Lighter hero, one screenshot, the install command right under it.","createdAt":\(day(16)),"spaceId":"personal","projectId":"site","placedBy":"user",
        "attachments":[{"name":"sketch.jpg","kind":"image"}]},
       {"id":"n7","title":"","text":"Ask about the offsite dates","createdAt":\(day(40)),"spaceId":null,"projectId":null},
       {"id":"n8","title":"Retro notes","text":"What went well: fewer flaky tests. What to change: smaller pull requests.","createdAt":\(day(75)),"spaceId":"northwind","projectId":null,"placedBy":"user"}
      ],"total":10}
      """)
    return page.notes
  }

  /// What the demo answers to a message: on a paired Mac it goes into the chat's session.
  static let reply = "This is the demo, so nothing was sent. On a paired Mac, your message goes into this chat’s session, as if you typed it there."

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
    var out = ["", "\(dim)> \(agent?.lastPrompt ?? started[agentId] ?? "Hello")\(off)", ""]
    if agentId.hasPrefix("new-") {
      out += ["\(bold)⏺\(off) This is the demo, so no agent runs. On a paired Mac this chat starts here.", ""]
      out += box([">"], plain: [">"])
    } else if agentId == "a1" {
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
      out += ["\(bold)⏺\(off) \(lastReply(agentId))", ""]
      out += box([">"], plain: [">"])
      out += ["\(dim)  ? for shortcuts\(off)"]
    }
    // a cursor that does not blink ([2 q): a UI test waits for every animation to end
    return "\u{1B}[2 q\u{1B}[2J\u{1B}[H" + out.joined(separator: "\r\n")
  }

  /// A fixture photo: a whiteboard sketch (boxes, arrows, a red mark), as a photo of one would look.
  static func image(_ name: String) -> Data? {
    if let w = world, let d = try? Data(contentsOf: w.appending(path: "files").appending(path: name)) { return d }
    guard name.hasSuffix(".jpg") else { return nil }
    let seed = name.utf8.reduce(0) { $0 + Int($1) }
    let size = CGSize(width: 800, height: 600)
    let image = UIGraphicsImageRenderer(size: size).image { ctx in drawBoard(ctx.cgContext, size: size, seed: seed) }
    return image.jpegData(compressionQuality: 0.8)
  }

  private static func drawBoard(_ cg: CGContext, size: CGSize, seed: Int) {
    let light = UIColor(white: 0.96, alpha: 1).cgColor
    let shade = UIColor(red: 0.86, green: 0.87, blue: 0.86, alpha: 1).cgColor
    if let board = CGGradient(colorsSpace: nil, colors: [light, shade] as CFArray, locations: [0, 1]) {
      cg.drawLinearGradient(board, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
    }
    UIColor(red: 0.14, green: 0.17, blue: 0.24, alpha: 0.9).setStroke()
    var boxes: [CGRect] = []
    for i in 0..<3 {
      let x = CGFloat(70 + i * 240)
      let y = CGFloat(170 + ((i + seed) % 2) * 120)
      boxes.append(CGRect(x: x, y: y, width: 170, height: 110))
    }
    for (i, r) in boxes.enumerated() {
      let box = UIBezierPath(roundedRect: r.insetBy(dx: CGFloat((i + seed) % 3), dy: 0), cornerRadius: 10)
      box.lineWidth = 5
      box.stroke()
      for line in 0..<2 {
        let y = r.minY + 38 + CGFloat(line * 28)
        let end = CGPoint(x: r.maxX - 30 - CGFloat(line * 30), y: y + 2)
        let scribble = UIBezierPath()
        scribble.move(to: CGPoint(x: r.minX + 22, y: y))
        scribble.addCurve(to: end, controlPoint1: CGPoint(x: r.midX - 20, y: y - 6), controlPoint2: CGPoint(x: r.midX + 20, y: y + 7))
        scribble.lineWidth = 3
        scribble.stroke()
      }
    }
    for i in 0..<(boxes.count - 1) {
      let from = CGPoint(x: boxes[i].maxX + 8, y: boxes[i].midY)
      let to = CGPoint(x: boxes[i + 1].minX - 10, y: boxes[i + 1].midY)
      let arrow = UIBezierPath()
      arrow.move(to: from)
      arrow.addQuadCurve(to: to, controlPoint: CGPoint(x: (from.x + to.x) / 2, y: min(from.y, to.y) - 40))
      arrow.move(to: to)
      arrow.addLine(to: CGPoint(x: to.x - 16, y: to.y - 12))
      arrow.move(to: to)
      arrow.addLine(to: CGPoint(x: to.x - 4, y: to.y - 20))
      arrow.lineWidth = 4
      arrow.stroke()
    }
    UIColor(red: 0.8, green: 0.2, blue: 0.18, alpha: 0.85).setStroke()
    let ring = UIBezierPath(ovalIn: boxes[seed % 3].insetBy(dx: -22, dy: -18))
    ring.lineWidth = 4
    ring.stroke()
  }
}

extension Agent {
  /// The chat with some fields changed (the demo's pin and archive), as the Mac would send it back.
  func patched(_ body: [String: Any]) -> Agent {
    guard var fields = (try? JSONSerialization.jsonObject(with: JSONEncoder().encode(self))) as? [String: Any] else { return self }
    fields.merge(body) { $1 }
    guard let data = try? JSONSerialization.data(withJSONObject: fields), let a = try? JSONDecoder().decode(Agent.self, from: data) else {
      return self
    }
    return a
  }
}

extension Space {
  /// The Space without one of its projects' copies (`-RealGone`).
  func without(checkout path: String) -> Space {
    let left = projects?.map { p in
      Project(id: p.id, title: p.title, agentCount: p.agentCount, lastActive: p.lastActive, path: p.path, checkouts: p.checkouts?.filter { $0.path != path })
    }
    return Space(id: id, title: title, root: root, projects: left, virtual: virtual, accounts: accounts, machine: machine, closed: closed)
  }
}

extension ChatMessage {
  /// A message the demo adds to a fixture chat.
  static func demo(_ role: String, _ text: String) -> ChatMessage {
    let m: [String: Any] = ["id": UUID().uuidString, "role": role, "ts": Date().timeIntervalSince1970 * 1000, "text": text]
    return try! JSONDecoder().decode(ChatMessage.self, from: JSONSerialization.data(withJSONObject: m))
  }
}
