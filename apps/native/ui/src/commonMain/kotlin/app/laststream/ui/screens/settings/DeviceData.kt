package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.StorageSpace
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/** Stockage hors ligne (settings-downloads.ts) : espace utilisé et suppression de tous les téléchargements. */
@Composable
internal fun DeviceDownloadsCard() {
    val downloads = LocalAppGraph.current.downloads
    val items by downloads.items.collectAsState()
    var space by remember { mutableStateOf<StorageSpace?>(null) }
    var purged by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(items.size) { space = runCatching { downloads.space() }.getOrNull() }
    SettingsCard(tx("Stockage", "Storage"), tx("Téléchargements hors ligne de cet appareil.", "Offline downloads on this device.")) {
        SettingRow(tx("Espace utilisé", "Used space"), spaceLine(items.size, space), first = true) {
            SettingValue(if (items.isEmpty()) tx("Aucun", "None") else tx("${items.size} fichier(s)", "${items.size} file(s)"))
        }
        if (items.isNotEmpty()) {
            SettingRow(tx("Tous les téléchargements", "All downloads"), tx("Efface tous les fichiers téléchargés sur cet appareil.", "Erases all downloaded files on this device.")) {
                SettingAction(tx("Tout supprimer", "Delete all"), {
                    scope.launch {
                        items.forEach { downloads.apply(it.id, DownloadAction.Remove) }
                        purged = true
                    }
                })
            }
        }
        if (purged) SettingMessage(tx("Téléchargements supprimés.", "Downloads deleted."))
    }
}

internal fun spaceLine(count: Int, space: StorageSpace?): String {
    if (count == 0) return tx("Aucun téléchargement pour l’instant.", "No downloads yet.")
    val s = space ?: return tx("$count téléchargement(s).", "$count download(s).")
    val usedMb = s.used / (1024L * 1024L)
    val freeGb = s.available?.let { it / (1024L * 1024L * 1024L) }
    return if (freeGb != null) tx("$usedMb Mo utilisés · $freeGb Go libres", "$usedMb MB used · $freeGb GB free")
    else tx("$usedMb Mo utilisés", "$usedMb MB used")
}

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
