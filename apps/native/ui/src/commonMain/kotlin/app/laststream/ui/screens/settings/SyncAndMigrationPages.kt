package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.laststream.core.api.ApiException
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationIssue
import app.laststream.core.model.MigrationNote
import app.laststream.core.model.MigrationProblem
import app.laststream.core.model.MigrationReaders
import app.laststream.core.model.MigrationReport
import app.laststream.core.model.MigrationSource
import app.laststream.core.model.StremioException
import app.laststream.core.model.StremioFailure
import app.laststream.core.repo.MigrationRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Carte « Importer depuis une autre app » (réf. `migration.ts`), dans Réglages › Compte : ouvre [MigrationWizardPage]. */
@Composable
internal fun MigrationEntryCard() {
    val overlay = LocalSettingsOverlay.current
    SettingsCard(
        tx("Importer depuis une autre app", "Import from another app"),
        tx(
            "Reprends ta bibliothèque, ta liste « À voir », tes vus et ta progression depuis Stremio, Simkl ou Nuvio.",
            "Bring your library, watchlist, watched history and progress from Stremio, Simkl or Nuvio.",
        ),
    ) {
        SettingRow(
            tx("Assistant de migration", "Migration assistant"),
            tx("Rien n’est modifié sur ton ancien compte", "Nothing changes on your old account"),
            first = true,
        ) {
            SettingAction(tx("Démarrer l’import", "Start import"), { overlay.show { MigrationWizardPage(onClose = overlay::close) } }, kind = LsButtonKind.Primary)
        }
    }
}

private enum class MigrationStep { Choose, Input, Preview, Running, Report }

/** Déroulé de l'assistant : source, lecture (compte ou export collé), aperçu, écriture, bilan. */
private class MigrationWizard(private val repo: MigrationRepository, private val scope: CoroutineScope) {
    var step by mutableStateOf(MigrationStep.Choose)
    var source by mutableStateOf(MigrationSource.Stremio)
        private set
    val email = TextFieldState()
    val password = TextFieldState()
    val export = TextFieldState()
    var reading by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var bundle by mutableStateOf<MigrationBundle?>(null)
        private set
    var selected by mutableStateOf(MigrationCategory.entries.toSet())
        private set
    var progress by mutableStateOf(0 to 0)
        private set
    var report by mutableStateOf<MigrationReport?>(null)
        private set

    fun pick(s: MigrationSource) {
        source = s
        error = null
        step = MigrationStep.Input
    }

    fun toggle(c: MigrationCategory) { selected = if (c in selected) selected - c else selected + c }

    fun readExport() = preview(MigrationReaders.parse(source, export.text.toString()))

    fun readAccount() {
        if (reading) return
        reading = true
        error = null
        scope.launch {
            try {
                preview(repo.readStremio(email.text.toString(), password.text.toString()))
            } catch (e: StremioException) {
                error = stremioError(e.failure)
            } finally {
                password.clearText()
                reading = false
            }
        }
    }

    private fun preview(b: MigrationBundle) {
        bundle = b
        selected = MigrationCategory.entries.toSet()
        step = MigrationStep.Preview
    }

    fun write() {
        val b = bundle ?: return
        step = MigrationStep.Running
        progress = 0 to b.usable(selected).size
        error = null
        scope.launch {
            try {
                report = repo.write(b, selected) { done, total -> progress = done to total }
                step = MigrationStep.Report
            } catch (_: ApiException) {
                error = tx("Ouvre un profil avant d’importer.", "Open a profile before importing.")
                step = MigrationStep.Preview
            }
        }
    }
}

@Composable
internal fun MigrationWizardPage(onClose: () -> Unit) {
    val repo = LocalAppGraph.current.migration
    val scope = rememberCoroutineScope()
    val w = remember(repo) { MigrationWizard(repo, scope) }
    OverlayPage(tx("Assistant de migration", "Migration assistant"), onClose) {
        when (w.step) {
            MigrationStep.Choose -> MigrationChooseStep(w::pick)
            MigrationStep.Input -> if (w.source == MigrationSource.Stremio) StremioAccountStep(w) else MigrationExportStep(w)
            MigrationStep.Preview -> w.bundle?.let { MigrationPreviewStep(w, it) }
            MigrationStep.Running -> SettingHint(tx("Import en cours : ${w.progress.first} sur ${w.progress.second}. Garde cette page ouverte.", "Importing: ${w.progress.first} of ${w.progress.second}. Keep this page open."))
            MigrationStep.Report -> w.report?.let { MigrationReportStep(it, onResume = w::write, onRestart = { w.step = MigrationStep.Choose }, onClose = onClose) }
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
private fun StremioAccountStep(w: MigrationWizard) {
    SettingHint(
        tx(
            "Connecte-toi à Stremio pour lire ta bibliothèque. Tes identifiants vont directement à Stremio : Laststream ne les reçoit pas et ne les garde pas.",
            "Sign in to Stremio to read your library. Your credentials go straight to Stremio: Laststream never receives or keeps them.",
        ),
    )
    SettingTextField(tx("E-mail Stremio", "Stremio email"), w.email)
    SettingTextField(tx("Mot de passe Stremio", "Stremio password"), w.password, kind = FieldKind.Password)
    w.error?.let { SettingMessage(it, error = true) }
    WizardActions {
        LsButton(
            if (w.reading) tx("Lecture…", "Reading…") else tx("Lire ma bibliothèque", "Read my library"),
            w::readAccount,
            enabled = !w.reading && w.email.text.isNotBlank() && w.password.text.isNotEmpty(),
        )
        LsButton(Strings.current.back, { w.step = MigrationStep.Choose }, kind = LsButtonKind.Ghost)
    }
}

@Composable
private fun MigrationExportStep(w: MigrationWizard) {
    SettingHint(tx("Colle le contenu du fichier exporté depuis ${migrationSourceLabel(w.source)}. Il est lu sur cet appareil.", "Paste the content of the file exported from ${migrationSourceLabel(w.source)}. It is read on this device."))
    SettingTextField(tx("Contenu de l’export", "Export content"), w.export, placeholder = tx("Colle ton fichier d’export ici…", "Paste your export file here…"))
    WizardActions {
        LsButton(tx("Analyser", "Analyse"), w::readExport)
        LsButton(Strings.current.back, { w.step = MigrationStep.Choose }, kind = LsButtonKind.Ghost)
    }
}

@Composable
private fun WizardActions(content: @Composable () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) { content() }
}

@Composable
private fun MigrationPreviewStep(w: MigrationWizard, bundle: MigrationBundle) {
    val counts = bundle.counts
    val usable = bundle.usable(w.selected).size
    val ignored = bundle.entries.count { it.skip != null }
    SettingsCard(
        tx("Aperçu · ${migrationSourceLabel(bundle.source)}", "Preview · ${migrationSourceLabel(bundle.source)}"),
        tx("Coche les catégories à importer sur ton profil.", "Select the categories to import into your profile."),
    ) {
        bundle.note?.let { SettingMessage(migrationNoteLabel(it), error = true) }
        w.error?.let { SettingMessage(it, error = true) }
        val present = MigrationCategory.entries.filter { (counts[it] ?: 0) > 0 }
        if (present.isEmpty()) {
            SettingHint(tx("Aucun élément importable trouvé.", "No importable items found."))
        } else {
            SettingChips(
                options = present.map { cat -> cat.name to "${migrationCategoryLabel(cat)} (${counts[cat]})" },
                selected = { key -> MigrationCategory.valueOf(key) in w.selected },
                onToggle = { key -> w.toggle(MigrationCategory.valueOf(key)) },
            )
        }
        if (ignored > 0) SettingHint(tx("$ignored élément(s) ne peuvent pas être repris : le bilan dira pourquoi.", "$ignored item(s) cannot be imported: the report will explain why."))
    }
    WizardActions {
        LsButton(tx("Importer ($usable)", "Import ($usable)"), w::write, enabled = usable > 0)
        LsButton(Strings.current.back, { w.step = MigrationStep.Input }, kind = LsButtonKind.Ghost)
    }
}

@Composable
private fun MigrationReportStep(report: MigrationReport, onResume: () -> Unit, onRestart: () -> Unit, onClose: () -> Unit) {
    SettingsCard(tx("Bilan de l’import · ${migrationSourceLabel(report.source)}", "Import report · ${migrationSourceLabel(report.source)}")) {
        if (report.remaining > 0) {
            SettingMessage(tx("Connexion perdue : il reste ${report.remaining} élément(s). Reprendre ne crée pas de doublon.", "Connection lost: ${report.remaining} item(s) left. Resuming creates no duplicates."), error = true)
        }
        SettingRow(tx("Importés", "Imported"), first = true) { SettingValue("${report.total}") }
        report.imported.forEach { (cat, count) -> SettingRow(migrationCategoryLabel(cat)) { SettingValue("$count") } }
        SettingRow(tx("Ignorés", "Skipped")) { SettingValue("${report.skipped.size}") }
        SettingRow(tx("Échecs", "Failed")) { SettingValue("${report.failed.size}") }
    }
    MigrationIssues(report.failed + report.skipped)
    WizardActions {
        if (report.remaining > 0) LsButton(tx("Reprendre", "Resume"), onResume)
        LsButton(tx("Terminer", "Done"), onClose, kind = if (report.remaining > 0) LsButtonKind.Ghost else LsButtonKind.Primary)
        LsButton(tx("Nouvel import", "New import"), onRestart, kind = LsButtonKind.Ghost)
    }
}

@Composable
private fun MigrationIssues(issues: List<MigrationIssue>) {
    if (issues.isEmpty()) return
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Ls.colors.surface).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LsText(tx("Éléments non repris", "Items not imported"), style = Ls.type.eyebrow, color = Ls.colors.dim, uppercase = true)
        issues.take(MAX_ISSUES).forEach { LsText("• ${it.title} : ${migrationProblemLabel(it.problem)}", style = Ls.type.bodySmall, color = Ls.colors.dim) }
        val more = issues.size - MAX_ISSUES
        if (more > 0) LsText(tx("et $more autre(s)", "and $more more"), style = Ls.type.bodySmall, color = Ls.colors.dim)
    }
}

private const val MAX_ISSUES = 10

internal fun migrationSourceLabel(s: MigrationSource): String = when (s) {
    MigrationSource.Stremio -> "Stremio"
    MigrationSource.Simkl -> "Simkl"
    MigrationSource.Nuvio -> "Nuvio"
}

internal fun migrationSourceHint(s: MigrationSource): String = when (s) {
    MigrationSource.Stremio -> tx("Connexion à ton compte : bibliothèque, vus et progression.", "Sign in to your account: library, watched and progress.")
    MigrationSource.Simkl -> tx("Export JSON ou CSV collé : films, séries et animes.", "Pasted JSON or CSV export: movies, shows and anime.")
    MigrationSource.Nuvio -> tx("Sauvegarde JSON collée : bibliothèque, favoris et positions.", "Pasted JSON backup: library, favourites and progress.")
}

internal fun migrationCategoryLabel(c: MigrationCategory): String = when (c) {
    MigrationCategory.Library -> tx("Ma liste", "My list")
    MigrationCategory.Watchlist -> tx("À voir plus tard", "Watch later")
    MigrationCategory.Favorites -> tx("Favoris (dans Ma liste)", "Favourites (in My list)")
    MigrationCategory.Watched -> tx("Vus", "Watched")
    MigrationCategory.Progress -> tx("Progression de lecture", "Playback progress")
}

internal fun migrationNoteLabel(n: MigrationNote): String = when (n) {
    MigrationNote.Empty -> tx("Rien à lire : colle d’abord ton export.", "Nothing to read: paste your export first.")
    MigrationNote.Unreadable -> tx("Contenu illisible : vérifie que l’export est complet.", "Unreadable content: check that the export is complete.")
    MigrationNote.NothingFound -> tx("Aucune bibliothèque reconnue.", "No library recognised.")
}

internal fun migrationProblemLabel(p: MigrationProblem): String = when (p) {
    MigrationProblem.UnsupportedType -> tx("ni un film ni une série", "neither a movie nor a show")
    MigrationProblem.NoIdentifier -> tx("titre propre à une extension, sans identifiant connu", "title specific to an add-on, with no known identifier")
    MigrationProblem.Dropped -> tx("marqué abandonné", "marked as dropped")
    MigrationProblem.NotOnTmdb -> tx("introuvable dans le catalogue", "not found in the catalogue")
    MigrationProblem.NoWatchedEpisode -> tx("aucun épisode vu", "no watched episode")
    MigrationProblem.UnreadableEpisodes -> tx("épisodes vus illisibles", "watched episodes unreadable")
    MigrationProblem.Refused -> tx("refusé par le serveur", "refused by the server")
}

internal fun stremioError(f: StremioFailure): String = when (f) {
    StremioFailure.Credentials -> tx("E-mail ou mot de passe Stremio incorrect.", "Wrong Stremio email or password.")
    StremioFailure.Network -> tx("Stremio est injoignable. Vérifie ta connexion puis réessaie.", "Stremio is unreachable. Check your connection and try again.")
    StremioFailure.Other -> tx("Stremio n’a pas répondu comme prévu. Réessaie plus tard.", "Stremio did not answer as expected. Try again later.")
}
