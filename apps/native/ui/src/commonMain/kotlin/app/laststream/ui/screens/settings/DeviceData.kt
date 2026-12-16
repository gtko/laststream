package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/** Données de cet appareil (settingsPanels.ts `dataCard`) : titres gardés pour le profil, et vider le cache du catalogue. */
@Composable
internal fun DeviceDataCard(profileName: String?) {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val list by graph.library.myList.collectAsState()
    var cleared by remember { mutableStateOf(false) }
    SettingsCard(tx("Données de cet appareil", "Data on this device")) {
        val name = profileName ?: "—"
        SettingRow(tx("Bibliothèque", "Library"), tx("Titres gardés pour le profil « $name » sur cet appareil.", "Titles kept for the “$name” profile on this device."), first = true) {
            SettingValue(libraryCount(list.size))
        }
        SettingRow(tx("Vider le cache", "Clear the cache"), tx("Supprime les réponses mémorisées du catalogue ; rien d’autre n’est effacé.", "Removes the catalogue’s stored answers; nothing else is erased.")) {
            SettingAction(tx("Vider le cache", "Clear the cache"), { scope.launch { graph.catalog.clearCache(); cleared = true } })
        }
        if (cleared) SettingMessage(tx("Cache vidé.", "Cache cleared."))
    }
}

/** « 3 titre(s) » (`{lib} titre(s)` du web). */
internal fun libraryCount(n: Int): String = tx("$n titre(s)", "$n title(s)")
