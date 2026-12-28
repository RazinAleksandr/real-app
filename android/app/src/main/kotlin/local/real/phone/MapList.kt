// The Map as a list, for a screen reader: the same Spaces, projects, chats and teams, one after another, with the same
// taps. A Space or project narrows it, a lead's mark leaves only its team; All shows everything again.
package local.real.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import realkit.Agent
import realkit.MapLayout
import realkit.houses

@Composable
fun MapList(state: MapState, chats: Map<String, Agent>, top: Dp, covered: Dp) {
    val layout = state.layout ?: return
    val teams = state.teams.associateBy { it.id }
    val picked = teams[state.picked]
    val inside = layout.regions.filter { !state.faded(it) }
    LazyColumn(Modifier.fillMaxSize().background(palette.page), contentPadding = PaddingValues(top = top + 8.dp, bottom = covered + 24.dp)) {
        if (picked != null) item("team") { Region("Team of ${picked.lead.title}", null, Type.headline, "Show every chat") { state.pick(null) } }
        for (r in inside) {
            val ids = if (r.kind == MapLayout.Kind.SPACE) emptyList() else layout.chats.values.filter { it.regionId == r.id && (picked == null || it.id in picked.ids) }.mapNotNull { chats[it.id] }
            if (picked != null && ids.isEmpty()) continue
            val space = r.kind == MapLayout.Kind.SPACE
            item(r.id) {
                val needs = chats.values.count { it.spaceId == r.spaceId && it.status == "needs_input" }
                val count = plural(r.count, "chat") + if (space && needs > 0) ", $needs need${if (needs == 1) "s" else ""} you" else ""
                Region(r.title, count, if (space) Type.title else Type.headline, "Show only this") { state.zoom(r) }
            }
            for (a in ids) {
                item(a.id) {
                    Box(Modifier.fillMaxWidth().clickable(onClickLabel = "Open its card", role = Role.Button) { state.selected = a.id }.semantics { selected = state.selected == a.id; if (a.houses) stateDescription = "Runs in the Space’s folder" }) {
                        ChatRow(a, lines = 1)
                    }
                }
                val team = teams[a.id] ?: continue
                item("lead:" + a.id) {
                    val on = picked?.id == a.id
                    Row(
                        Modifier.fillMaxWidth().clearAndSetSemantics {
                            contentDescription = "${a.title} leads ${plural(team.helpers.size, "chat")}"
                            stateDescription = team.summary
                            role = Role.Button
                            selected = on
                            onClick(if (on) "Show every chat" else "Show its team") { state.pick(a.id); true }
                        }.clickable { state.pick(a.id) }.heightIn(min = 48.dp).padding(start = 35.dp, end = 14.dp),
                        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
                    ) {
                        Glyph(Icons.branch, 16.dp, palette.link)
                        Words("Leads ${plural(team.helpers.size, "chat")} · ${team.summary}", Type.sub, color = palette.link)
                    }
                }
            }
        }
    }
}

/** A Space's or project's name: a heading to jump by, and a button. */
@Composable
private fun Region(title: String, count: String?, style: TextStyle, action: String, onClick: () -> Unit) = FlowRow(
    Modifier.fillMaxWidth().clickable(onClickLabel = action, role = Role.Button, onClick = onClick).semantics(mergeDescendants = true) { heading() }.heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 8.dp),
    Arrangement.spacedBy(8.dp), Arrangement.Center,
) {
    Words(title, style, Modifier.align(Alignment.CenterVertically))
    if (count != null) Words(count, Type.sub, Modifier.align(Alignment.CenterVertically), palette.secondary)
}
