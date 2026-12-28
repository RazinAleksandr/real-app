// New chat, New Space and file links: the examples of ios/RealKit realkit-check (newchat.swift, main.swift).
package realkit

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking

private inline fun <reified T> decode(s: String): T = RealJson.decodeFromString(s)

class NewChatTest {
    private val git: Project = decode(
        """{"id":"atlas","title":"atlas","path":"/w/atlas","checkouts":[{"path":"/w/atlas/atlas-main","branch":"main","main":true},{"path":"/w/atlas/zeta","branch":"feat/a"},{"path":"/w/atlas/alpha","branch":"fix/b"},{"path":"/w/atlas/alpha/inner","branch":"feat/c"}]}""",
    )
    private val clone: Project = decode("""{"id":"web","title":"web","path":"/w/web","checkouts":[{"path":"/w/web","branch":"main","main":true}]}""")
    private val plain: Project = decode("""{"id":"notes","title":"notes"}""")
    private val main = RunFolder.Main
    private val project = RunFolder.ProjectFolder
    private val root = RunFolder.Root

    @Test fun `the folders a chat can run in`() {
        assertEquals(listOf(listOf(root), listOf(project, root), listOf(main, root), listOf(main, project, root)), listOf(null, plain, clone, git).map(RunFolder::fixed))
        // a project in Git starts in its main copy; a worktree of an earlier chat is not taken again
        assertEquals(main, RunFolder.initial(git, null, listOf("root", "root")))
        assertEquals(main, RunFolder.initial(git, "/w/atlas/zeta", emptyList()))
        assertNull(RunFolder.Worktree("/w/atlas/zeta").remembered)
        // remembered while the project has it
        assertEquals(listOf(root, project), listOf("root", "project").map { RunFolder.initial(git, it, emptyList()) })
        assertEquals(main, RunFolder.initial(clone, "project", emptyList()))
        assertEquals(root, RunFolder.initial(null, "project", emptyList()))
        // outside Git it goes with most chats of the Space
        assertEquals(listOf(root, project, root), listOf(emptyList(), listOf("project", null, "root"), listOf("project", "root")).map { RunFolder.initial(plain, null, it) })
        assertEquals(root, RunFolder.initial(plain, "root", listOf("project")))
        // a worktree that is gone is not offered, nor is the main copy as one
        assertEquals(listOf(true, false, false), listOf("zeta", "old", "atlas-main").map { RunFolder.Worktree("/w/atlas/$it").isOffered(git) })
        assertFalse(RunFolder.Worktree("/w/atlas/zeta").isOffered(null))
        assertEquals(mapOf("runIn" to "checkout", "checkout" to "/w/atlas/atlas-main"), main.body(git))
        assertEquals(mapOf("runIn" to "checkout", "checkout" to "/w/atlas/zeta"), RunFolder.Worktree("/w/atlas/zeta").body(git))
        assertEquals(listOf(mapOf("runIn" to "project"), mapOf("runIn" to "root")), listOf(project.body(git), root.body(null)))
        assertTrue(listOf(main, project, root, RunFolder.Worktree("/w/x")).all { RunFolder.saved(it.saved) == it })
    }

    @Test fun `worktrees by when a chat last ran in them, then by name`() {
        val chats: List<Agent> = decode(
            """[{"id":"1","status":"idle","cwd":"/w/atlas/zeta/src","lastActive":50},{"id":"2","status":"idle","cwd":"/w/atlas/zeta","lastActive":20},{"id":"3","status":"idle","cwd":"/w/atlas/alpha/inner","lastActive":90},{"id":"4","status":"idle","cwd":"/w/atlas/zeta-2","lastActive":99},{"id":"5","status":"idle"}]""",
        )
        val trees = Worktree.list(git, chats)
        assertEquals(listOf("inner" to 90.0, "zeta" to 50.0, "alpha" to null), trees.map { it.checkout.name to it.lastUsed })
        assertEquals(listOf("alpha"), trees.filter { it.matches("FIX b") }.map { it.checkout.name })
        assertTrue(trees.none { it.matches("nope") })
    }

    @Test fun `one row per login, the Space's own first`() {
        val space: Space = decode("""{"id":"n","title":"N","accounts":{"claude":{"id":"n","loggedIn":true,"email":"dev@n.example","orgName":"N","label":"N"},"qwen":{"loggedIn":false,"signIn":"terminal","label":"qwen3"}}}""")
        val known: List<Account> = decode("""[{"id":"default","agent":"claude","loggedIn":true,"email":"me@home.example","label":"me@home.example"},{"id":"n","agent":"claude"},{"id":"codex","agent":"codex","loggedIn":true},{"id":"x","agent":"claude","problem":"not_installed"}]""")
        val own = space.accounts!!["claude"]!!
        val qwen = space.accounts!!["qwen"]!!
        assertEquals(listOf("n", "default"), space.accounts("claude", known).map { it.id })
        assertEquals(listOf("n"), space.accounts("claude", emptyList()).map { it.id })
        assertTrue(space.accounts("codex", known).isEmpty())
        assertEquals(listOf("dev@n.example", "N", null, "qwen3"), listOf(own.who, own.detail, known[0].detail, qwen.who))
        assertTrue(qwen.isOut && !known[1].isOut)
        val team: Space = decode("""{"id":"t","title":"T","accounts":{"claude":{"id":"t","agent":"claude","loggedIn":true,"email":"Dev@n.example","orgName":"Team"},"codex":{"id":"codex","agent":"codex","loggedIn":true,"email":"dev@n.example"}}}""")
        val folders: List<Account> = decode(
            """[{"id":"default","agent":"claude","loggedIn":true,"email":"dev@n.example","orgId":"1","orgName":"Team"},
             {"id":"t","agent":"claude","loggedIn":true,"email":"Dev@n.example","orgId":"1","orgName":"Team"},
             {"id":"b-old","agent":"claude","loggedIn":false,"problem":"expired","email":"dev@n.example","orgId":"2","orgName":"Team"},
             {"id":"b-new","agent":"claude","loggedIn":null,"email":"dev@n.example","orgId":"2","orgName":"Team"},
             {"id":"b","agent":"claude","loggedIn":true,"email":"DEV@n.example","orgId":"2","orgName":"Team"},
             {"id":"b2","agent":"claude","loggedIn":true,"email":"dev@n.example","orgId":"2","orgName":"Team"},
             {"id":"glm","agent":"claude","loggedIn":true,"email":"dev@n.example","orgId":"1","provider":{"host":"api.example","model":"glm"}},
             {"id":"none1","agent":"claude","loggedIn":false},{"id":"none2","agent":"claude","loggedIn":false},
             {"id":"codex","agent":"codex","loggedIn":true,"email":"dev@n.example"},{"id":"codex-x","agent":"codex","loggedIn":true,"email":"dev@n.example"}]""",
        )
        assertEquals(listOf("t", "b", "glm", "none1", "none2"), team.accounts("claude", folders).map { it.id })
        assertEquals(listOf("codex"), team.accounts("codex", folders).map { it.id })
        assertEquals(listOf("t", "b", "b", "glm", "t", "t"), listOf("default", "b-old", "b2", "glm", "gone", null).map { team.account("claude", it, folders)?.id })
        assertEquals(1, decode<Space>("""{"id":"r~abc","title":"R","machine":"abc","accounts":{"claude":{"id":"default"}}}""").accounts("claude", known).size)
        assertEquals(1, decode<Space>("""{"id":"o","title":"O","accounts":{"claude":{"email":"a@b.example","loggedIn":true}}}""").accounts("claude", known).size)
    }

    @Test fun `permissions with the computer's default, none for an agent without the choice`() {
        val p: ChatPermissions = decode("""{"mode":"auto","agents":{"claude":{"modes":["ask","auto","full"],"mode":"auto"},"qwen":{"modes":["ask","auto","full"],"mode":null},"codex":{"modes":[],"mode":null,"custom":true}}}""")
        assertEquals("auto", p.choice("claude")?.mode)
        assertEquals(3, p.choice("qwen")?.modes?.size)
        assertNull(p.choice("qwen")?.mode)
        assertNull(p.choice("codex") ?: p.choice("other"))
    }

    @Test fun `a draft is kept whole, at its own computer`() {
        var kept: String? = null
        fun draft(words: String) = NewChatDraft("n", "atlas", words, "", "codex", "work", "/w/atlas/zeta", "ask")
        val drafts = NewChatDrafts(null) { kept = it }
        drafts["mac"] = draft("one")
        drafts["server"] = draft("two")
        drafts["mac", "note/1"] = draft("three")
        val again = NewChatDrafts(kept) { kept = it }
        assertEquals(listOf(draft("one"), draft("two"), null, draft("three"), null), listOf(again["mac"], again["server"], again["other"], again["mac", "note/1"], again["mac", "note/2"]))
        assertEquals(listOf("server", "mac", null), listOf(listOf("mac", "server"), listOf("mac"), listOf("other")).map(again::latest))
        again.remove("mac")
        again["server"] = null
        assertNull(again["mac", "note/1"])
        assertNull(kept)
    }

    @Test fun `New Space, its folder and the folders of chats outside`() {
        assertEquals(listOf("side-project", "u-ni-code-2"), listOf("Side Project!", "Ünïcode 2").map(NewSpace::slug))
        assertEquals("~/work/acme-corp", NewSpace.folder("Acme Corp", listOf("/Users/dev/work/northwind", "/Users/dev/work/fabrikam", "/Users/dev/projects")))
        assertEquals(listOf("~/work/acme", ""), listOf("acme", "  ").map { NewSpace.folder(it, emptyList()) })
        fun other(cwd: String, space: String = "other") = Agent(cwd, spaceId = space, cwd = cwd)
        val outside = listOf("acme/api", "acme/web", "acme").map { other("/Users/dev/work/$it") } + listOf(other("/Users/dev/scratch"), other("/Users/dev"), other("/tmp/x"), other("/Users/dev/work/northwind/api"), other("/Users/dev/work/acme/api", "n"))
        assertEquals(
            listOf(NewSpace.Suggestion("~/work/acme", "Acme", 2, 2), NewSpace.Suggestion("~/scratch", "Scratch", 1, 0), NewSpace.Suggestion("~/work", "Work", 1, 1)),
            NewSpace.suggestions(outside, listOf("/Users/dev/work/northwind")),
        )
    }
}

class AttachmentStepsTest {
    private fun paste(w: String) = InputStep.Paste(w)

    @Test fun `each attachment is its own paste, with the spaces the agent leaves out`() {
        val two = listOf(AttachmentSteps.Item(listOf("/u/a.jpg")), AttachmentSteps.Item(listOf("/u/b.pdf")))
        assertEquals(listOf(paste("/u/a.jpg"), InputStep.Type(" "), paste("/u/b.pdf")) to false, AttachmentSteps.of(two, codex = false))
        assertEquals(listOf<InputStep>(paste("/u/a.jpg"), paste("/u/b.pdf")) to true, AttachmentSteps.of(two, codex = true))
        val note = AttachmentSteps.Item(listOf("@~/j/note.md", "/j/p.png"), note = true)
        assertEquals(listOf(paste("/u/a.jpg"), paste(" @~/j/note.md "), paste("/j/p.png")) to false, AttachmentSteps.of(two.take(1) + note, codex = false))
        assertEquals(listOf(" hi", "hi", ""), listOf(AttachmentSteps.text("hi", false, false), AttachmentSteps.text("hi", true, false), AttachmentSteps.text("", false, false)))
    }
}

class FileLinksTest {
    private fun texts(s: String) = FileLinks.findPaths(s).map { it.text }
    private fun link(text: String, dir: Boolean = false) = text to FileLink(text, "/w/$text", space = true, dir = dir)

    @Test fun `what looks like a path`() {
        assertEquals(listOf("src/app.js:12", "README.md", "docs/plan.md"), texts("See src/app.js:12, README.md and https://x.example/a.js. Also www.site.example/x, a*b/c and docs/plan.md."))
        assertEquals(listOf("flush.ts"), texts("Edit flush.ts: then run it / and stop"))
        val quoted = texts("Open \"~/My Notes/plan v2.md\" now, don't stop it's fine")
        assertTrue("~/My Notes/plan v2.md" in quoted && quoted.none { "t stop" in it })
    }

    @Test fun `the longest that exists wins, a folder is no link`() {
        val found = texts("see results/examples/clip.mp4 now").map { FileLinks.Found(it, 4, 4 + it.length) } + FileLinks.Found("results/examples/", 4, 21)
        val ok = mapOf(link("results/examples/clip.mp4"), link("results/examples/", dir = true))
        assertEquals(listOf("results/examples/clip.mp4"), FileLinks.pickHits(found, ok).map { it.text })
        assertTrue(FileLinks.pickHits(found.drop(1), ok).isEmpty())
    }

    @Test fun `a Markdown link's target`() {
        assertEquals(
            listOf("/Users/dev/a b.md", "docs/x y.md", null, null, null, null),
            listOf("file:///Users/dev/a%20b.md", "docs/x%20y.md#top", "https://x.example/a.md", "#top", "file://other/x.md", "//cdn.example/x.js").map(FileLinks::hrefPath),
        )
        assertEquals(listOf("lib/stream", "results/examples/"), FileLinks.namedFolders(listOf("results/examples/", "src/app.js", "clip_A.mp4", "src/app.js:3", "lib/stream")))
    }

    @Test fun `what a message asks, and its text cut into links`() {
        val asked = FileLinks.request("Fixed in **src/stream/flush.ts:42**. The plan is [here](docs/plan%20v2.md), notes in `My Notes/a b.md`,\nthe clips in results/examples/ (clip_A.mp4, clip_B.mp4).\n\n```\nsrc/one line.ts\n```")
        assertTrue(asked.paths.containsAll(listOf("src/stream/flush.ts:42", "docs/plan v2.md", "My Notes/a b.md", "results/examples/", "clip_A.mp4", "clip_B.mp4", "src/one line.ts")), asked.paths.toString())
        assertTrue("results/examples/" in asked.bases && "**src/stream/flush.ts:42**" !in asked.paths)
        val ok = mapOf(link("clip_A.mp4"), link("My Notes/a b.md"))
        assertEquals(listOf("the (" to null, "clip_A.mp4" to "/w/clip_A.mp4", ", clip_B.mp4)" to null), FileLinks.split("the (clip_A.mp4, clip_B.mp4)", ok).map { it.first to it.second?.path })
        assertEquals(listOf("My Notes/a b.md"), FileLinks.split("My Notes/a b.md", ok, code = true).map { it.second?.text })
    }

    @Test fun `messages on screen ask once, together, and the answers are remembered`() = runBlocking {
        val asked = mutableListOf<List<String>>()
        val cache = FileLinkCache(this) { _, paths, bases ->
            asked += paths.sorted() + bases.map { "base:$it" }
            paths.filter { it != "missing.md" }.map { FileLink(it, "/w/$it", space = true) }
        }
        fun ask(paths: List<String>, bases: List<String> = emptyList()) = FileLinks.Request(paths, bases)
        val one = async { cache.links("a1", ask(listOf("src/a.ts", "missing.md"))) }
        val two = async { cache.links("a1", ask(listOf("src/b.ts"))) }
        assertEquals(setOf("src/a.ts"), one.await().keys)
        assertEquals(setOf("src/b.ts"), two.await().keys)
        assertEquals(listOf(listOf("missing.md", "src/a.ts", "src/b.ts")), asked)
        cache.links("a1", ask(listOf("src/a.ts", "missing.md")))
        assertEquals(1, asked.size)
        cache.links("a1", ask(listOf("src/a.ts", "clip.mp4"), listOf("results/")))
        assertEquals(listOf("clip.mp4", "base:results/"), asked[1])
    }
}
