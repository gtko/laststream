package app.laststream.ui.screens.sources

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.BoxModel
import app.laststream.core.model.DetectedBox
import app.laststream.core.repo.SourceListRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastState
import app.laststream.ui.screens.settings.SettingRow
import app.laststream.ui.screens.settings.SettingsCard
import kotlinx.coroutines.launch

/** Nom affiché d'une box détectée. */
internal fun boxName(model: BoxModel): String = when (model) {
    BoxModel.Freebox -> "Freebox"
    BoxModel.HdHomeRun -> "HDHomeRun"
    BoxModel.FritzBox -> "FRITZ!Box"
}

/**
 * TV et chaînes (sourcesTv.ts, tvDetect.ts) : les box et tuners du réseau trouvés tout seuls (Freebox, HDHomeRun,
 * FRITZ!Box), à ajouter d'un geste, et les playlists déjà ajoutées.
 */
@Composable
internal fun SourcesTvSection(repo: SourceListRepository, toast: LsToastState, onAddIptv: () -> Unit = {}) {
    val t = SourcesText.current
    val lists by repo.tvLists.collectAsState()
    var found by remember { mutableStateOf<List<DetectedBox>?>(null) }
    var round by remember { mutableStateOf(0) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(round) {
        found = null
        found = repo.detectBoxes().filter { it.channels > 0 }
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(t.tvTitle, style = Ls.type.cardTitle.copy(fontSize = 18.sp, fontWeight = FontWeight.Bold))
        SettingsCard(t.onYourNetwork, t.onYourNetworkLead) {
            val boxes = found
            when {
                boxes == null -> LsText(t.searching, style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.dim)
                boxes.isEmpty() -> LsText(t.channels(0), style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.dim)
                else -> boxes.forEachIndexed { i, box ->
                    val added = lists.any { it.url == box.url }
                    SettingRow(boxName(box.model), t.channels(box.channels), first = i == 0) {
                        LsButton(if (added) t.connected else t.addList, {
                            scope.launch { repo.addTvList(boxName(box.model), box.url).onSuccess { toast.show(t.saved) }.onFailure { toast.show(t.error(it.message)) } }
                        }, size = LsButtonSize.Small, enabled = !added)
                    }
                }
            }
            Row(androidx.compose.ui.Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LsButton(t.searchAgain, { round++ }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, enabled = found != null)
                LsButton(t.addIptv, onAddIptv, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            }
        }
        if (lists.isNotEmpty()) SettingsCard(t.myLists) {
            lists.forEachIndexed { i, list ->
                SettingRow(list.name, listOfNotNull(SourcesLogic.hostOf(list.url).ifBlank { null }, t.channels(list.channels).takeIf { list.channels > 0 }).joinToString(" · "), first = i == 0) {
                    LsButton(t.remove, {
                        scope.launch { repo.removeTvList(list.id).onSuccess { toast.show(t.saved) }.onFailure { toast.show(t.error(it.message)) } }
                    }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
                }
            }
        }
    }
}
