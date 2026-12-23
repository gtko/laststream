package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import app.laststream.core.model.AppUpdateState
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Cherche une nouvelle version à l'ouverture puis toutes les 6 h, et l'annonce une fois par version. */
@Composable
internal fun AppUpdateHost(toast: LsToastState) {
    val updates = LocalAppGraph.current.updates
    LaunchedEffect(updates) {
        delay(START_DELAY_MS)
        var announced: String? = null
        while (true) {
            updates.check()
            val update = (updates.state.value as? AppUpdateState.Available)?.update
            if (update != null && update.build != announced) {
                announced = update.build
                toast.show(tx("Version ${update.name} disponible", "Version ${update.name} available"), tx("Mettre à jour", "Update"), ANNOUNCE_MS) {
                    launch { updates.install() }
                }
            }
            delay(CHECK_EVERY_MS)
        }
    }
    val state by updates.state.collectAsState()
    LaunchedEffect(state is AppUpdateState.Failed) {
        if (state is AppUpdateState.Failed) toast.show(tx("Mise à jour impossible, réessaie dans les réglages", "Update failed, try again in settings"))
    }
}

/** Réglages › Cet appareil › À propos : mise à jour en attente, son avancement, ou un nouvel essai. */
@Composable
internal fun AppUpdateRow() {
    val updates = LocalAppGraph.current.updates
    val state by updates.state.collectAsState()
    val scope = rememberCoroutineScope()
    val label = tx("Mise à jour", "Update")
    when (val s = state) {
        AppUpdateState.None -> Unit
        is AppUpdateState.Downloading -> SettingRow(label) { SettingValue(tx("Téléchargement, ${s.percent} %", "Downloading, ${s.percent}%")) }
        else -> SettingRow(label, updateNote(s)) {
            val action = if (s is AppUpdateState.Failed) tx("Réessayer", "Try again") else tx("Mettre à jour", "Update")
            LsButton(action, { scope.launch { updates.install() } })
        }
    }
}

private fun updateNote(state: AppUpdateState): String = when (state) {
    is AppUpdateState.Available -> tx("La version ${state.update.name} est prête à être installée.", "Version ${state.update.name} is ready to install.")
    is AppUpdateState.Installing -> tx("Suis les étapes affichées par ton appareil.", "Follow the steps shown by your device.")
    else -> tx("Le téléchargement n’a pas abouti.", "The download did not complete.")
}

private const val START_DELAY_MS = 8_000L
private const val CHECK_EVERY_MS = 6 * 3_600_000L
private const val ANNOUNCE_MS = 12_000L
