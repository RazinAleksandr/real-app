// The Map's Team view (ios/Real/TeamList.swift): one lead chat and the work it gave out, in the order a person needs it:
// what waits for you first, what nobody touched for a day behind one row. Rows and lead chats keep their places while it
// is open (`settle`). A tap on a row opens the chat's card, as on the Map.
package local.real.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import realkit.Agent
import realkit.Team
import realkit.TeamGroup
import realkit.Work
import realkit.mapAge
import realkit.settle

/** The trunk's x, under the middle of the lead's dot, and how far its branches reach. */
private val TRUNK = 19.dp
private val REACH = 40.dp
private val TOP = 8.dp

/** The order on the screen; a new one, when Team opens again, is a fresh order. */
private class Order {
    var first: String? = null
    var leads: Map<Boolean, List<String>>? = null
    val rows = HashMap<String, Map<TeamGroup, List<String>>>()
    /** Leads whose chats were all old when they first showed: one folded row would be an empty screen. */
    val alone = HashMap<String, Boolean>()

    /** The lead chats: first the teams where someone waits or works, then by their last activity. */
    fun sorted(teams: List<Team>): List<Team> {
        val groups = settle(teams, { it.id }, { it.isActive }, { it.last }, leads)
        leads = groups.mapValues { (_, l) -> l.map { it.id } }
        val list = groups[true].orEmpty() + groups[false].orEmpty()
        if (list.none { it.id == first }) first = list.firstOrNull()?.id
        return list
    }

    fun items(team: Team, now: Double, older: Boolean?): List<Item> {
        val groups = settle(team.helpers, { it.id }, { it.group(now) }, { it.last }, rows[team.id])
        rows[team.id] = groups.mapValues { (_, l) -> l.map { it.id } }
        val open = older ?: alone.getOrPut(team.id) { groups.keys == setOf(TeamGroup.OLDER) }
        return TeamGroup.entries.flatMap { g ->
            val list = groups[g] ?: return@flatMap emptyList()
            val rows = list.map { Item.Row(it) }
            if (g == TeamGroup.OLDER) listOf(Item.Older(list.size, open)) + if (open) rows else emptyList() else listOf(Item.Head(g, list.size)) + rows
        }
    }
}

private sealed interface Item {
    val key: String

    data class Head(val group: TeamGroup, val count: Int) : Item { override val key get() = "head:$group" }
    data class Row(val helper: Team.Helper) : Item { override val key get() = helper.id }
    data class Older(val count: Int, val open: Boolean) : Item { override val key get() = "older" }
}

/** `lead`: whose team the person picked; null: the first one when Team opened. */
@Composable
fun TeamList(all: List<Team>, lead: String?, pick: (String) -> Unit, covered: Dp, open: (String) -> Unit) {
    val order = remember { Order() }
    /** Whether a lead's old chats show, once the person said so. */
    val older = remember { mutableStateMapOf<String, Boolean>() }
    val now = LocalNow.current
    val teams = remember(all) { order.sorted(all) }
    val team = teams.firstOrNull { it.id == lead } ?: teams.firstOrNull { it.id == order.first } ?: return
    val unfolded = older[team.id]
    val items = remember(team, now, unfolded) { order.items(team, now.toDouble(), unfolded) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 12.dp, bottom = covered + 24.dp)) {
        if (teams.size > 1) item("leads") { Leads(teams, team, pick) }
        item("lead:" + team.id) { Lead(team) { open(team.id) } }
        items(items, { it.key }) { i ->
            val last = i === items.last()
            Box(Modifier.animateItem().padding(horizontal = 16.dp)) {
                when (i) {
                    is Item.Head -> Head(i)
                    is Item.Row -> HelperRow(i.helper, now, last) { open(i.helper.id) }
                    is Item.Older -> Words(
                        if (i.open) "Show fewer" else "Show ${i.count} older", Type.sub,
                        Modifier.fillMaxWidth().rail(true, last).clickable(role = Role.Button) { older[team.id] = !i.open }.heightIn(min = 48.dp).padding(start = REACH + 10.dp, top = TOP, bottom = TOP),
                        palette.secondary,
                    )
                }
            }
        }
    }
}

private fun chats(t: Team) = plural(t.helpers.size, "chat")

/** With several teams: whose to show. */
@Composable
private fun Leads(teams: List<Team>, shown: Team, pick: (String) -> Unit) =
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 6.dp), Arrangement.spacedBy(8.dp)) {
        for (t in teams) {
            val on = t.id == shown.id
            val ink = if (on) palette.page else palette.text
            // the chip is 36 high in a 48 dp target
            Box(
                Modifier.heightIn(min = 48.dp).clip(CircleShape).clickable(role = Role.Tab) { pick(t.id) }.semantics(mergeDescendants = true) { selected = on; contentDescription = "${t.lead.title}, ${chats(t)}" },
                Alignment.Center,
            ) {
                Row(Modifier.clearAndSetSemantics {}.heightIn(min = 36.dp).background(if (on) palette.text else palette.fill, CircleShape).padding(horizontal = 14.dp, vertical = 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    Words(t.lead.title, Type.sub.copy(fontWeight = FontWeight.SemiBold), color = ink, lines = 1)
                    Words("${t.helpers.size}", Type.sub, color = ink.copy(alpha = 0.7f), lines = 1)
                }
            }
        }
    }

@Composable
private fun Lead(team: Team, open: () -> Unit) = Row(
    Modifier.padding(horizontal = 16.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).border(1.dp, palette.line, RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = open)
        .semantics(mergeDescendants = true) {}.padding(14.dp),
    Arrangement.spacedBy(10.dp),
) {
    Box(Modifier.height(lineOf(22)), Alignment.Center) { StatusDot(team.lead.dot, 10.dp) }
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Words(team.lead.title, Type.headline)
        Words("${chats(team)} · ${team.summary}", Type.note, color = palette.secondary)
    }
}

@Composable
private fun Head(i: Item.Head) {
    val ink = when (i.group) { TeamGroup.NEEDS -> palette.needsText; TeamGroup.FAILED -> palette.failed; else -> palette.secondary }
    Row(
        Modifier.fillMaxWidth().rail(false, false).semantics(mergeDescendants = true) { heading() }.padding(start = REACH + 10.dp, top = 18.dp, bottom = 2.dp), Arrangement.spacedBy(5.dp),
    ) {
        Words(i.group.label, Type.note.copy(fontWeight = FontWeight.SemiBold), color = ink)
        Words("${i.count}", Type.note, color = ink)
    }
}

@Composable
private fun HelperRow(h: Team.Helper, now: Long, last: Boolean, open: () -> Unit) {
    val model = LocalModel.current
    val a = h.agent
    val big = largeText
    val at = h.whenText { mapAge(it, now.toDouble()) }
    val says = h.says?.takeIf { it.isNotEmpty() }?.let(::preview)
    // one sentence, the time in words
    val spoken = listOfNotNull(a.title, h.work.label, h.whenText { spokenAgo(it, now).removeSuffix(" ago") }, placeName(model, a), says?.text).filter { it.isNotEmpty() }.joinToString(", ")
    @Composable
    fun When() = Words(at, Type.small.copy(fontFeatureSettings = "tnum"), color = if (h.work == Work.NEEDS) palette.needsText else palette.secondary, lines = 1)
    val name = Type.sub.copy(fontWeight = FontWeight.Medium)
    Row(
        Modifier.fillMaxWidth().rail(true, last).clearAndSetSemantics { contentDescription = spoken; role = Role.Button; onClick("Open its card") { open(); true } }
            .clickable(onClick = open).heightIn(min = 48.dp).padding(vertical = TOP).padding(start = REACH + 6.dp),
        Arrangement.spacedBy(9.dp),
    ) {
        Box(Modifier.height(lineOf(20)), Alignment.Center) { StatusDot(a.dot) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            if (big) {
                Words(a.title, name, lines = 2)
                Location(model, a)
                When()
            } else Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    // the name first, the place in what it leaves
                    Words(a.title, name, Modifier.weight(1f, fill = false), lines = 1)
                    Location(model, a)
                }
                When()
            }
            if (says != null) Words(says, Type.note, color = if (h.work == Work.NEEDS || h.work == Work.FAILED) palette.text else palette.secondary, lines = if (big) 3 else 1)
        }
    }
}

/** Its project; a chat of the Space itself: the Space. */
private fun placeName(model: AppModel, a: Agent): String = model.space(a.spaceId).let { s -> (if (a.projectId == null) s?.title else s?.projectTitle(a.projectId)).orEmpty() }

@Composable
private fun Location(model: AppModel, a: Agent) = Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
    Box(Modifier.size(7.dp).background(palette.space(a.spaceId, model.spaces), RoundedCornerShape(2.dp)))
    Words(placeName(model, a), Type.small, color = palette.secondary, lines = 1)
}

/** The height of a row's first line at the system's font size: its dot and the branch of the tree stand on its middle. */
@Composable
private fun lineOf(sp: Int): Dp = 1.dp * (sp * LocalDensity.current.fontScale)

/** The tree on the left: the trunk from the lead, and a branch to this row's dot. */
@Composable
private fun Modifier.rail(branch: Boolean, last: Boolean): Modifier {
    val color = palette.secondary.copy(alpha = 0.6f)
    val middle = TOP + lineOf(20) / 2
    return drawBehind {
        val x = TRUNK.toPx()
        val y = middle.toPx()
        val r = 8.dp.toPx()
        val path = Path().apply {
            moveTo(x, 0f)
            lineTo(x, if (last) y - r else size.height)
            if (branch) {
                moveTo(x, y - r)
                quadraticTo(x, y, x + r, y)
                lineTo(REACH.toPx(), y)
            }
        }
        drawPath(path, color, style = Stroke(1.4.dp.toPx()))
    }
}
