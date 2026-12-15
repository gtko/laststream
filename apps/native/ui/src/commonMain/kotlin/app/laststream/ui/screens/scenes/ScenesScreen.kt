package app.laststream.ui.screens.scenes

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.SceneCatalog
import app.laststream.core.model.SceneDef
import app.laststream.core.model.SceneMood
import app.laststream.core.model.Scenes
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.discover.PageColumn
import app.laststream.ui.screens.discover.PageHead
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.wallClockMs
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory

/** Graine du tirage du jour pour le profil ouvert (le même que sur le web pour ce profil, ce jour-là). */
fun sceneSeed(graph: AppGraph): String {
    val profile = (graph.auth.state.value as? AuthState.SignedIn)?.profile?.id
    return Scenes.seed(localToday(), profile)
}

/** Les 10 scènes du jour du profil, celles déjà vues reléguées en fin de tirage. */
fun dailyScenes(graph: AppGraph): List<SceneDef> =
    Scenes.dailyPick(SceneCatalog.ALL, sceneSeed(graph), Scenes.freshSeen(graph.tonight.seenScenes(), wallClockMs()))

/**
 * Scènes cultes (web : scenesPage.ts, variante A) : les 10 scènes du jour, puis une rangée par humeur. Une scène ouvre
 * sa lecture : le film est retrouvé, le moment de la réplique cherché dans les sous-titres, et la lecture démarre un peu
 * avant. [id] ouvre directement une scène (lien de l'accueil).
 */
@Composable
fun ScenesScreen(id: String? = null) {
    val graph = LocalAppGraph.current
    val text = DiscoveryText.current
    val memory = rememberFocusMemory()
    val daily = remember { dailyScenes(graph) }
    val seed = remember { sceneSeed(graph) }
    var open by remember(id) { mutableStateOf(id?.let { k -> SceneCatalog.ALL.firstOrNull { it.id == k } }) }
    RestoreFocus(memory) { daily.firstOrNull()?.let { memory.requester("scene:daily:${it.id}") } }
    PageColumn {
        item(key = "head") { PageHead(text.scenes, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), lead = text.scenesLead) }
        item(key = "daily") { SceneRow(text.scenesOfDay, "daily", daily, memory) { open = it } }
        SceneMood.entries.forEach { mood ->
            item(key = "mood:${mood.id}") {
                SceneRow(text.sceneMood(mood.id), mood.id, Scenes.ofMood(SceneCatalog.ALL, mood, seed).take(14), memory) { open = it }
            }
        }
    }
    SceneDialog(open) { open = null }
}

/** Rangée de répliques. */
@Composable
fun SceneRow(title: String, rowId: String, scenes: List<SceneDef>, memory: FocusMemory, onOpen: (SceneDef) -> Unit) {
    ContentRow(scenes, title = title, key = { it.id }) { _, s ->
        SceneTile(s, { onOpen(s) }, Modifier.focusKey(memory, "scene:$rowId:${s.id}"))
    }
}

/** Carte d'une réplique (`.sc-card`) : citation en italique, film et année dessous, humeur en sur-titre. */
@Composable
fun SceneTile(s: SceneDef, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val text = DiscoveryText.current
    val w = if (LocalLsMetrics.current.isMobile) 240.dp else 320.dp
    FocusableCard(onClick, modifier.width(w), contentDescription = s.q) {
        val shape = RoundedCornerShape(LocalLsMetrics.current.cardRadius)
        Column(
            Modifier.fillMaxWidth().height(if (LocalLsMetrics.current.isMobile) 150.dp else 180.dp).cardMedia(LocalLsMetrics.current.cardRadius)
                .clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(18.dp),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            s.moods.firstOrNull()?.let { LsText(text.sceneMood(it.id), style = type.eyebrow, color = colors.accent, uppercase = true) }
            LsText("« " + Scenes.line(s, Strings.current.code) + " »", style = type.body15.copy(fontSize = 17.sp, fontStyle = FontStyle.Italic), maxLines = 3)
            LsText(listOfNotNull(s.t, s.year.toString()).joinToString(" · "), style = type.cardMeta, color = colors.muted, maxLines = 1)
        }
    }
}
