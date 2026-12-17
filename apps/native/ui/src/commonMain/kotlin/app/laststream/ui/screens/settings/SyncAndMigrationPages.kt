package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationLogic
import app.laststream.core.model.MigrationReport
import app.laststream.core.model.MigrationSource
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

private enum class MigrationStep { Choose, Input, Preview, Report }

/**
 * Carte « Importer depuis une autre app » (réf. `migration.ts`) affichée dans Réglages › Compte,
 * en complément de `SyncCard` (Trakt & Simkl). Ouvre l'assistant guidé [MigrationWizardPage].
 */
@Composable
internal fun MigrationEntryCard() {
    val overlay = LocalSettingsOverlay.current
    SettingsCard(
        tx("Importer depuis une autre app", "Import from another app"),
        tx(
            "Migre ta bibliothèque, ta liste « À voir », tes vus et ta progression depuis Stremio, Plex, Simkl ou Nuvio.",
            "Migrate your library, watchlist, watched history and progress from Stremio, Plex, Simkl or Nuvio.",
        ),
    ) {
        SettingRow(
            tx("Assistant de migration", "Migration assistant"),
            tx("Stremio, Plex, Simkl, Nuvio · lecture locale sur cet appareil", "Stremio, Plex, Simkl, Nuvio · parsed locally on this device"),
            first = true,
        ) {
            SettingAction(
                tx("Démarrer l’import", "Start import"),
                { overlay.show { MigrationWizardPage(onClose = overlay::close) } },
                kind = LsButtonKind.Primary,
            )
        }
    }
}

/**
 * Assistant de migration guidé (réf. `migration.ts`, `migrationReport.ts`) :
 * 1) Choix de la source (Stremio, Plex, Simkl, Nuvio)
 * 2) Saisie / collage de l'export (ou chargement d'un exemple)
 * 3) Aperçu par catégorie avec sélection explicite
 * 4) Rapport d'import détaillé (importés, ignorés, échecs, détail par catégorie).
 */
@Composable
internal fun MigrationWizardPage(onClose: () -> Unit) {
    var step by remember { mutableStateOf(MigrationStep.Choose) }
    var source by remember { mutableStateOf(MigrationSource.Stremio) }
    val payload = rememberTextFieldState()
    var bundle by remember { mutableStateOf<MigrationBundle?>(null) }
    var selectedCats by remember { mutableStateOf(MigrationCategory.entries.toSet()) }
    var report by remember { mutableStateOf<MigrationReport?>(null) }

    OverlayPage(tx("Assistant de migration", "Migration assistant"), onClose) {
        when (step) {
            MigrationStep.Choose -> MigrationChooseStep { picked ->
                source = picked
                payload.setTextAndPlaceCursorAtEnd("")
                step = MigrationStep.Input
            }
            MigrationStep.Input -> MigrationInputStep(
                source = source,
                payload = payload,
                onBack = { step = MigrationStep.Choose },
                onAnalyze = { raw ->
                    bundle = MigrationLogic.parse(source, raw)
                    selectedCats = MigrationCategory.entries.toSet()
                    step = MigrationStep.Preview
                },
            )
            MigrationStep.Preview -> bundle?.let { b ->
                MigrationPreviewStep(
                    bundle = b,
                    selected = selectedCats,
                    onToggle = { cat -> selectedCats = if (cat in selectedCats) selectedCats - cat else selectedCats + cat },
                    onBack = { step = MigrationStep.Input },
                    onImport = {
                        report = MigrationLogic.runImport(b, selectedCats)
                        step = MigrationStep.Report
                    },
                )
            }
            MigrationStep.Report -> report?.let { r ->
                MigrationReportStep(
                    report = r,
                    onRestart = { step = MigrationStep.Choose },
                    onClose = onClose,
                )
            }
        }
    }
}

@Composable
private fun MigrationChooseStep(onPick: (MigrationSource) -> Unit) {
    SettingHint(
        tx(
            "Choisis d’où viennent tes données. Tu verras exactement ce qui sera importé avant toute modification.",
            "Choose where your data comes from. You will see what is about to be imported before anything changes.",
        ),
    )
    SettingsCard(tx("Sources prises en charge", "Supported sources")) {
        MigrationSource.entries.forEachIndexed { i, src ->
            SettingRow(migrationSourceLabel(src), migrationSourceHint(src), first = i == 0) {
                SettingAction(tx("Choisir", "Select"), { onPick(src) })
            }
        }
    }
}

@Composable
private fun MigrationInputStep(
    source: MigrationSource,
    payload: androidx.compose.foundation.text.input.TextFieldState,
    onBack: () -> Unit,
    onAnalyze: (String) -> Unit,
) {
    SettingHint(
        tx(
            "Source : ${migrationSourceLabel(source)}. Les données sont analysées localement sur cet appareil sans rien modifier sur ton ancien compte.",
            "Source: ${migrationSourceLabel(source)}. Data is parsed locally on this device without modifying your old account.",
        ),
    )
    SettingTextField(
        tx("Contenu de l’export (JSON ou CSV)", "Export content (JSON or CSV)"),
        payload,
        placeholder = tx("Colle ton fichier d’export ici…", "Paste your export file here…"),
    )
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        SettingAction(tx("Charger un exemple", "Load sample"), { payload.setTextAndPlaceCursorAtEnd(MigrationLogic.samplePayload(source)) })
        LsButton(tx("Analyser", "Analyse"), { onAnalyze(payload.text.toString()) })
        LsButton(Strings.current.back, onBack, kind = LsButtonKind.Ghost)
    }
}

@Composable
private fun MigrationPreviewStep(
    bundle: MigrationBundle,
    selected: Set<MigrationCategory>,
    onToggle: (MigrationCategory) -> Unit,
    onBack: () -> Unit,
    onImport: () -> Unit,
) {
    val counts = MigrationLogic.categoryCounts(bundle)
    val usableCount = MigrationLogic.filterUsable(bundle, selected).size
    val skippedPre = bundle.entries.count { it.skipReason != null }

    SettingsCard(
        tx("Aperçu · ${migrationSourceLabel(bundle.source)}", "Preview · ${migrationSourceLabel(bundle.source)}"),
        tx("Coche les catégories à importer sur ton profil.", "Select the categories to import into your profile."),
    ) {
        bundle.notes.forEach { SettingMessage(it, error = true) }
        val nonEmpty = MigrationCategory.entries.filter { (counts[it] ?: 0) > 0 }
        if (nonEmpty.isEmpty()) {
            SettingHint(tx("Aucun élément importable trouvé dans ce fichier.", "No importable items found in this file."))
        } else {
            SettingChips(
                options = nonEmpty.map { cat -> cat.name to "${migrationCategoryLabel(cat)} (${counts[cat] ?: 0})" },
                selected = { key -> MigrationCategory.valueOf(key) in selected },
                onToggle = { key -> onToggle(MigrationCategory.valueOf(key)) },
            )
        }
        if (skippedPre > 0) {
            SettingHint(tx("$skippedPre élément(s) ignoré(s) — le rapport précisera pourquoi.", "$skippedPre item(s) skipped — the report will explain why."))
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        LsButton(Strings.current.back, onBack, kind = LsButtonKind.Ghost)
        LsButton(
            tx("Importer ($usableCount)", "Import ($usableCount)"),
            onImport,
            enabled = usableCount > 0,
        )
    }
}

@Composable
private fun MigrationReportStep(
    report: MigrationReport,
    onRestart: () -> Unit,
    onClose: () -> Unit,
) {
    SettingsCard(
        tx("Rapport d’import · ${migrationSourceLabel(report.source)}", "Import report · ${migrationSourceLabel(report.source)}"),
    ) {
        SettingRow(tx("Importés", "Imported"), first = true) { SettingValue("${report.imported}") }
        SettingRow(tx("Ignorés", "Skipped")) { SettingValue("${report.skipped}") }
        SettingRow(tx("Échecs", "Failed")) { SettingValue("${report.failed}") }
        report.byCategory.entries.forEach { (cat, count) ->
            SettingRow(migrationCategoryLabel(cat)) { SettingValue("$count") }
        }
    }
    if (report.skippedDetails.isNotEmpty()) {
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Ls.colors.surface).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            LsText(tx("Détails des éléments ignorés", "Skipped item details"), style = Ls.type.eyebrow, color = Ls.colors.dim, uppercase = true)
            report.skippedDetails.take(10).forEach { line ->
                LsText("• $line", style = Ls.type.bodySmall, color = Ls.colors.dim)
            }
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        LsButton(tx("Nouvel import", "New import"), onRestart, kind = LsButtonKind.Ghost)
        LsButton(tx("Terminer", "Done"), onClose)
    }
}

internal fun migrationSourceLabel(s: MigrationSource): String = when (s) {
    MigrationSource.Stremio -> "Stremio"
    MigrationSource.Plex -> "Plex"
    MigrationSource.Simkl -> "Simkl"
    MigrationSource.Nuvio -> "Nuvio"
}

internal fun migrationSourceHint(s: MigrationSource): String = when (s) {
    MigrationSource.Stremio -> tx("Bibliothèque, vus et progression (JSON).", "Library, watched and progress (JSON).")
    MigrationSource.Plex -> tx("Titres vus et médiathèque (JSON ou CSV).", "Watched titles and library (JSON or CSV).")
    MigrationSource.Simkl -> tx("Films, séries et animes (JSON ou CSV).", "Movies, shows and anime (JSON or CSV).")
    MigrationSource.Nuvio -> tx("Sauvegarde bibliothèque, favoris et positions (JSON).", "Library backup, favourites and progress (JSON).")
}

internal fun migrationCategoryLabel(c: MigrationCategory): String = when (c) {
    MigrationCategory.Library -> tx("Bibliothèque", "Library")
    MigrationCategory.Watchlist -> tx("Liste « À voir »", "Watchlist")
    MigrationCategory.Favorites -> tx("Favoris", "Favourites")
    MigrationCategory.Watched -> tx("Vus", "Watched")
    MigrationCategory.Progress -> tx("Progression de lecture", "Playback progress")
}
