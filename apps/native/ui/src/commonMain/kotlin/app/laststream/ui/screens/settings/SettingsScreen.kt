package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Account
import app.laststream.core.model.Profile
import app.laststream.core.model.SourceEntry
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.NavColumn
import app.laststream.ui.design.rememberNavColumns
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.onBackKey
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.sources.SourcesPanel
import kotlinx.coroutines.delay

/** Version affichée dans « À propos » (fournie par l'app ; défaut : version de l'APK Android). */
val LocalAppVersion = staticCompositionLocalOf { "2.0.0-native" }

/**
 * Moteur de rendu de l'interface affiché dans « À propos » (bureau : Direct3D, OpenGL, Metal ou logiciel), pour voir
 * d'un coup d'œil un repli logiciel dû au pilote graphique (docs/performance.md) ; null : ligne masquée.
 */
val LocalRenderInfo = compositionLocalOf<String?> { null }

/** Catégories des Réglages (settings-ui.ts `CATEGORIES` du web, dans le même ordre). */
enum class SettingsSection { Playback, Languages, Appearance, Home, Family, Sources, Device, Account }

/** Page ou fenêtre posée par-dessus les Réglages (éditeur de profil, liste d'options, confirmations), au niveau de l'écran entier. */
@Stable
class SettingsOverlay(internal val attached: Boolean = false) {
    var content: (@Composable () -> Unit)? by mutableStateOf(null)
        private set
    var dialog: (@Composable () -> Unit)? by mutableStateOf(null)
        private set

    fun show(c: @Composable () -> Unit) { content = c }
    fun close() { content = null }
    fun showDialog(c: @Composable () -> Unit) { dialog = c }
    fun closeDialog() { dialog = null }
}

internal val LocalSettingsOverlay = compositionLocalOf { SettingsOverlay() }

/** Ce que voit une page des Réglages : préférences, compte et profil ouvert. */
internal class SettingsContext(val prefs: AppPreferences, val account: Account?, val profile: Profile?) {
    val kid: Boolean get() = profile?.kid == true
    /** Profil principal du compte (code parental). */
    val main: Profile? get() = account?.profiles?.firstOrNull { it.isMain }
    /** Profil principal hors session verrouillée : gère les profils, le foyer et le code parental. */
    val owner: Boolean get() = profile?.isMain == true && account?.locked != true
}

/**
 * Réglages (refonte V2 du web, settings-nav.css et settings.css) : menu à gauche et page à droite en large et en TV ; sur
 * téléphone, liste des catégories avec leur résumé, puis la page choisie. Tout est enregistré tout seul.
 */
@Composable
fun SettingsScreen() {
    SettingsScreen(initial = null)
}

@Composable
internal fun SettingsScreen(initial: SettingsSection?) {
    val graph = LocalAppGraph.current
    val prefs = rememberAppPreferences()
    val auth by graph.auth.state.collectAsState()
    val signed = auth as? AuthState.SignedIn
    val ctx = SettingsContext(prefs, signed?.account, signed?.profile)
    LaunchedEffect(ctx.profile?.id) { if (prefs.profileId != ctx.profile?.id) prefs.load(ctx.profile?.id) }
    val sections = visibleSections(ctx)
    val sourceEntries by graph.sourceList.entries.collectAsState()
    var section by rememberSaveable { mutableStateOf(initial ?: SettingsSection.Playback) }
    val overlay = remember { SettingsOverlay(attached = true) }
    val highlight = remember { SettingsHighlight() }
    CompositionLocalProvider(LocalSettingsOverlay provides overlay, LocalSettingsHighlight provides highlight) {
        // Page posée : seule à l'écran (le focus de la télécommande ne passe pas derrière) ; la page des Réglages garde
        // son état (rubrique ouverte, défilement) pour le retour.
        val pages = rememberSaveableStateHolder()
        Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
            val c = overlay.content
            if (c != null) c()
            else pages.SaveableStateProvider("settings") {
                if (Ls.metrics.isMobile) MobileSettings(sections, initial, ctx, sourceEntries, section) { section = it }
                else WideSettings(sections, ctx, section) { section = it }
            }
            overlay.dialog?.invoke()
        }
    }
}

private fun visibleSections(ctx: SettingsContext): List<SettingsSection> {
    val canManageSources = (ctx.owner || ctx.account == null) && !ctx.kid
    return SettingsSection.entries.filter {
        (it != SettingsSection.Home || !ctx.kid) && (it != SettingsSection.Sources || canManageSources)
    }
}

@Composable
private fun MobileSettings(sections: List<SettingsSection>, initial: SettingsSection?, ctx: SettingsContext, sourceEntries: List<SourceEntry>, section: SettingsSection, onSection: (SettingsSection) -> Unit) {
    val metrics = Ls.metrics
    val nav = LocalNavigator.current
    var open by rememberSaveable { mutableStateOf(initial != null) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).onBackKey(open) { open = false }
            .padding(start = metrics.gutter, end = metrics.gutter, top = 12.dp, bottom = 120.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        LsRoundButton(LsIcons.Back, { if (open) open = false else nav.back() }, Strings.current.back)
        if (open) {
            SectionPage(section, ctx)
            return@Column
        }
        LsText(Strings.current.settings, style = Ls.type.pageTitle.copy(fontSize = 34.sp))
        val highlight = LocalSettingsHighlight.current
        SettingsFinder(settingsIndex(sections), mobile = true, onPick = { onSection(it.section); open = true; highlight.show(it) }) {
            Column {
                sections.forEachIndexed { i, sec ->
                    if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(Ls.colors.line))
                    SettingsNavItem(sectionTitle(sec), sectionSummary(sec, ctx, sourceEntries), false, mobile = true, onClick = { onSection(sec); open = true })
                }
            }
        }
        SavedNote()
    }
}

@Composable
private fun WideSettings(sections: List<SettingsSection>, ctx: SettingsContext, section: SettingsSection, onSection: (SettingsSection) -> Unit) {
    val metrics = Ls.metrics
    val tv = metrics.isTv
    val nav = LocalNavigator.current
    // Changer de rubrique : la page de droite repart du haut.
    val columns = rememberNavColumns("rubriques", section)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxSize().padding(start = metrics.gutter, end = metrics.gutter),
            horizontalArrangement = Arrangement.spacedBy(if (tv || maxWidth < 1024.dp) 40.dp else 64.dp),
        ) {
            Column(Modifier.width(if (tv) 250.dp else 260.dp).padding(top = if (tv) 96.dp else 104.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                LsText(Strings.current.settings, Modifier.padding(horizontal = 14.dp), style = Ls.type.rowTitle.copy(fontSize = 26.sp, letterSpacing = (-0.02).em))
                // TV : la sélection part de la rubrique courante, comme le web.
                val navFocus = remember { FocusRequester() }
                if (tv) LaunchedEffect(Unit) {
                    repeat(10) { if (runCatching { navFocus.requestFocus() }.isSuccess) return@LaunchedEffect; delay(32) }
                }
                NavColumn(columns, 0) {
                    val highlight = LocalSettingsHighlight.current
                    SettingsFinder(settingsIndex(sections), mobile = false, onPick = { onSection(it.section); highlight.show(it) }) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            for (sec in sections) {
                                SettingsNavItem(
                                    sectionTitle(sec), null, sec == section, mobile = false,
                                    onClick = { onSection(sec) }, onFocus = { onSection(sec) },
                                    focusRequester = if (sec == section) navFocus else null,
                                )
                            }
                        }
                    }
                }
            }
            Column(Modifier.weight(1f).fillMaxSize().verticalScroll(rememberScrollState()).padding(top = if (tv) 96.dp else 104.dp, bottom = 110.dp)) {
                Box(Modifier.widthIn(max = if (tv) 820.dp else 720.dp).fillMaxWidth()) { NavColumn(columns, 1) { SectionPage(section, ctx) } }
                Box(Modifier.height(28.dp))
                SavedNote()
            }
        }
    }
    if (!tv) LsRoundButton(LsIcons.Back, { nav.back() }, Strings.current.back, Modifier.padding(start = metrics.gutter, top = 22.dp))
}

/** « Tout est enregistré tout seul. » (`.set-saved`). */
@Composable
private fun SavedNote() {
    LsText(tx("Tout est enregistré tout seul.", "Everything is saved automatically."), style = Ls.type.bodySmall.copy(fontSize = 13.sp), color = Ls.colors.dim)
}

internal fun sectionTitle(sec: SettingsSection): String = when (sec) {
    SettingsSection.Playback -> tx("Lecture", "Playback")
    SettingsSection.Languages -> tx("Langues", "Languages")
    SettingsSection.Appearance -> tx("Apparence", "Appearance")
    SettingsSection.Home -> tx("Accueil", "Home")
    SettingsSection.Family -> tx("Famille", "Family")
    SettingsSection.Sources -> SourcesText.current.title
    SettingsSection.Device -> tx("Cet appareil", "This device")
    SettingsSection.Account -> tx("Compte", "Account")
}

/** Résumé d'une catégorie sous son nom (téléphone) : valeurs du moment quand elles parlent (settingsPreview.ts `navSubs`). */
private fun sectionSummary(sec: SettingsSection, ctx: SettingsContext, sourceEntries: List<SourceEntry>): String {
    val prefs = ctx.prefs
    return when (sec) {
        SettingsSection.Playback -> if (prefs.autoNext) tx("Intro, épisode suivant, qualité", "Intro, next episode, quality") else tx("Un épisode à la fois", "One episode at a time")
        SettingsSection.Languages -> languageLabel(prefs.audioLang) + tx(", sinon ", ", otherwise ") + secondLabel(prefs.audioLang2)
        SettingsSection.Appearance -> tx("Ambiance et couleur", "Theme and colour")
        SettingsSection.Home -> tx("Ce qui est proposé ou non", "What is suggested or not")
        SettingsSection.Family -> tx("Code parental, scènes sensibles", "Parental code, sensitive scenes")
        SettingsSection.Sources -> if (sourceEntries.isNotEmpty()) SourcesText.current.summary(sourceEntries.size, sourceEntries.count { it.enabled }) else tx("Médiathèque, extensions, TV", "Media library, add-ons, TV")
        SettingsSection.Device -> tx("Lecteur, affichage, version", "Player, display, version")
        SettingsSection.Account -> ctx.profile?.name?.let { tx("Profil « $it », foyer", "Profile “$it”, household") } ?: tx("Profil, foyer, données", "Profile, household, data")
    }
}

@Composable
private fun SectionPage(section: SettingsSection, ctx: SettingsContext) {
    Column(verticalArrangement = Arrangement.spacedBy(36.dp)) {
        LsText(sectionTitle(section), style = Ls.type.pageTitle.copy(fontSize = if (Ls.metrics.isMobile) 30.sp else 40.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.03).em))
        when (section) {
            SettingsSection.Playback -> PlaybackPage(ctx)
            SettingsSection.Languages -> LanguagesPage(ctx)
            SettingsSection.Appearance -> AppearancePage(ctx.prefs)
            SettingsSection.Home -> HomePage(ctx.prefs.options)
            SettingsSection.Family -> FamilyPage(ctx)
            SettingsSection.Sources -> SourcesPanel()
            SettingsSection.Device -> DevicePage(ctx.prefs, ctx.profile?.name)
            SettingsSection.Account -> AccountPage(ctx)
        }
    }
}
