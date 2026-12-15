package app.laststream.ui.screens.settings

import androidx.compose.runtime.compositionLocalOf
import kotlinx.coroutines.delay
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Profile
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsAccents
import app.laststream.ui.design.LsAvatar
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsPalettes
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.onBackKey
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.LsRings
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/** Version affichée dans « À propos » (fournie par l'app ; défaut : version de l'APK Android). */
val LocalAppVersion = staticCompositionLocalOf { "2.0.0-native" }

/**
 * Moteur de rendu de l'interface affiché dans « À propos » (bureau : Direct3D, OpenGL, Metal ou logiciel), pour voir
 * d'un coup d'œil un repli logiciel dû au pilote graphique (docs/performance.md) ; null : ligne masquée.
 */
val LocalRenderInfo = compositionLocalOf<String?> { null }

/** Catégories des réglages (refonte V2 du web, version de base). */
enum class SettingsSection { Playback, Languages, Appearance, Device, Account }

/**
 * Réglages (refonte V2 du web, settings-nav.css et settings.css) : menu à gauche et page à droite en large et en TV ; sur
 * téléphone, liste des catégories avec leur résumé, puis la page choisie. Lecture, langues (interface, audio,
 * sous-titres), apparence (ambiance et accent du profil), cet appareil (taille de l'interface TV, version), compte
 * (profil, changer de profil, déconnexion).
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
    val profile = (auth as? AuthState.SignedIn)?.profile
    LaunchedEffect(profile?.id) { if (prefs.profileId != profile?.id) prefs.load(profile?.id) }
    val metrics = Ls.metrics
    val mobile = metrics.isMobile
    var section by rememberSaveable { mutableStateOf(initial ?: SettingsSection.Playback) }
    var mobileOpen by rememberSaveable { mutableStateOf(initial != null) }
    val nav = LocalNavigator.current
    val s = Strings.current

    Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        if (mobile) {
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).onBackKey(mobileOpen) { mobileOpen = false }
                    .padding(start = metrics.gutter, end = metrics.gutter, top = 12.dp, bottom = 120.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                LsRoundButton(LsIcons.Back, { if (mobileOpen) mobileOpen = false else nav.back() }, s.back)
                if (!mobileOpen) {
                    LsText(s.settings, style = Ls.type.pageTitle.copy(fontSize = 34.sp))
                    Column {
                        SettingsSection.entries.forEachIndexed { i, sec ->
                            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(Ls.colors.line))
                            SettingsNavItem(sectionTitle(sec), sectionSummary(sec, prefs, profile), false, mobile = true, onClick = { section = sec; mobileOpen = true })
                        }
                    }
                } else {
                    SectionPage(section, prefs, profile)
                }
            }
        } else {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val tv = metrics.isTv
                Row(
                    Modifier.fillMaxSize().padding(start = metrics.gutter, end = metrics.gutter),
                    horizontalArrangement = Arrangement.spacedBy(if (tv) 40.dp else if (maxWidth < 1024.dp) 40.dp else 64.dp),
                ) {
                    Column(
                        Modifier.width(if (tv) 250.dp else 260.dp).padding(top = if (tv) 96.dp else 104.dp),
                        verticalArrangement = Arrangement.spacedBy(18.dp),
                    ) {
                        LsText(s.settings, Modifier.padding(horizontal = 14.dp), style = Ls.type.rowTitle.copy(fontSize = 26.sp, letterSpacing = (-0.02).em))
                        // TV : la sélection part de la rubrique courante, comme le web.
                        val navFocus = remember { FocusRequester() }
                        if (tv) LaunchedEffect(Unit) {
                            repeat(10) { if (runCatching { navFocus.requestFocus() }.isSuccess) return@LaunchedEffect; delay(32) }
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            for (sec in SettingsSection.entries) {
                                SettingsNavItem(
                                    sectionTitle(sec), null, sec == section, mobile = false,
                                    onClick = { section = sec }, onFocus = { section = sec },
                                    focusRequester = if (sec == section) navFocus else null,
                                )
                            }
                        }
                    }
                    Column(
                        Modifier.weight(1f).fillMaxSize().verticalScroll(rememberScrollState())
                            .padding(top = if (tv) 96.dp else 104.dp, bottom = 110.dp),
                    ) {
                        Box(Modifier.widthIn(max = if (tv) 820.dp else 680.dp)) { SectionPage(section, prefs, profile) }
                    }
                }
            }
            if (!metrics.isTv) {
                LsRoundButton(LsIcons.Back, { nav.back() }, s.back, Modifier.padding(start = metrics.gutter, top = 22.dp))
            }
        }
    }
}

private fun sectionTitle(sec: SettingsSection): String = when (sec) {
    SettingsSection.Playback -> tx("Lecture", "Playback")
    SettingsSection.Languages -> tx("Langues", "Languages")
    SettingsSection.Appearance -> tx("Apparence", "Appearance")
    SettingsSection.Device -> tx("Cet appareil", "This device")
    SettingsSection.Account -> tx("Compte", "Account")
}

/** Résumé d'une catégorie sous son nom (téléphone). */
private fun sectionSummary(sec: SettingsSection, prefs: AppPreferences, profile: Profile?): String = when (sec) {
    SettingsSection.Playback -> if (prefs.autoNext) tx("Enchaîne les épisodes", "Plays episodes back to back") else tx("Un épisode à la fois", "One episode at a time")
    SettingsSection.Languages -> languageLabel(prefs.audioLang) + tx(", sinon ", ", otherwise ") + (if (prefs.audioLang2 == AppPreferences.ORIGINAL) Strings.current.originalVersion else languageLabel(prefs.audioLang2))
    SettingsSection.Appearance -> tx("Ambiance et couleur", "Theme and colour")
    SettingsSection.Device -> tx("Interface et version", "Interface and version")
    SettingsSection.Account -> profile?.name?.let { tx("Profil « $it »", "Profile “$it”") } ?: tx("Profil et compte", "Profile and account")
}

private val LANGS = listOf("fr", "en", "es", "de", "it", "ja", "pt")

private fun languageLabel(code: String): String = when (code) {
    "fr" -> tx("Français", "French")
    "en" -> tx("Anglais", "English")
    "es" -> tx("Espagnol", "Spanish")
    "de" -> tx("Allemand", "German")
    "it" -> tx("Italien", "Italian")
    "ja" -> tx("Japonais", "Japanese")
    "pt" -> tx("Portugais", "Portuguese")
    else -> code.uppercase()
}

@Composable
private fun SectionPage(section: SettingsSection, prefs: AppPreferences, profile: Profile?) {
    Column(verticalArrangement = Arrangement.spacedBy(36.dp)) {
        LsText(sectionTitle(section), style = Ls.type.pageTitle.copy(fontSize = if (Ls.metrics.isMobile) 30.sp else 40.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.03).em))
        when (section) {
            SettingsSection.Playback -> PlaybackPage(prefs)
            SettingsSection.Languages -> LanguagesPage(prefs)
            SettingsSection.Appearance -> AppearancePage(prefs)
            SettingsSection.Device -> DevicePage(prefs)
            SettingsSection.Account -> AccountPage(profile)
        }
    }
}

@Composable
private fun PlaybackPage(prefs: AppPreferences) {
    SettingsCard(tx("Séries", "Shows")) {
        SettingRow(tx("Enchaîner l’épisode suivant", "Play the next episode"), tx("Lance l’épisode suivant à la fin de l’épisode.", "Starts the next episode when one ends."), first = true) {
            SettingSwitch(prefs.autoNext, tx("Enchaîner l’épisode suivant", "Play the next episode")) { prefs.updateAutoNext(it) }
        }
    }
    SettingsCard(tx("Lancement", "Starting")) {
        val start = prefs.playMode == AppPreferences.PlayMode.Start
        SettingRow(
            tx("Quand j’appuie sur Lire", "When I press Play"),
            if (start) tx("Avec la meilleure source, sans passer par la liste.", "With the best source, without the list.")
            else tx("La liste des sources s’ouvre d’abord.", "The list of sources opens first."),
            first = true,
        ) {
            SettingSegmented(
                listOf(AppPreferences.PlayMode.Start to tx("Démarrer", "Start"), AppPreferences.PlayMode.Choose to tx("Choisir la source", "Choose the source")),
                prefs.playMode,
            ) { prefs.updatePlayMode(it) }
        }
    }
}

@Composable
private fun LanguagesPage(prefs: AppPreferences) {
    val langs = LANGS.map { it to languageLabel(it) }
    SettingsCard(tx("Audio", "Audio")) {
        SettingRow(tx("Langue audio principale", "Main audio language"), tx("La piste utilisée en priorité.", "The track used first."), first = true) {
            SettingSelect(tx("Langue audio principale", "Main audio language"), langs, prefs.audioLang) { prefs.updateAudioLang(it) }
        }
        SettingRow(tx("Langue audio secondaire", "Second audio language"), tx("Utilisée quand la principale manque dans la source. « Version originale » prend la langue d’origine du titre.", "Used when the main one is missing. “Original version” uses the title’s original language.")) {
            SettingSelect(tx("Langue audio secondaire", "Second audio language"), listOf(AppPreferences.ORIGINAL to Strings.current.originalVersion) + langs, prefs.audioLang2) { prefs.updateAudioLang2(it) }
        }
    }
    SettingsCard(Strings.current.subtitles) {
        SettingRow(tx("Sous-titres hors langue principale", "Subtitles for other languages"), tx("Les active quand l’audio n’est pas dans la langue principale.", "Turns them on when the audio isn’t in the main language."), first = true) {
            SettingSwitch(prefs.subtitlesOn, tx("Sous-titres hors langue principale", "Subtitles for other languages")) { prefs.updateSubtitlesOn(it) }
        }
        SettingRow(tx("Langue des sous-titres", "Subtitle language"), tx("Pistes du fichier d’abord, puis sous-titres externes.", "File tracks first, then external subtitles.")) {
            SettingSelect(tx("Langue des sous-titres", "Subtitle language"), listOf(AppPreferences.SAME to tx("Identique à la langue principale", "Same as the main language")) + langs, prefs.subtitleLang) { prefs.updateSubtitleLang(it) }
        }
    }
    SettingsCard(tx("Application", "App")) {
        SettingRow(Strings.current.interfaceLanguage, tx("Langue des menus et des textes de Laststream. En automatique, celle de l’appareil.", "Language of Laststream’s menus and texts. Automatic follows the device."), first = true) {
            SettingSelect(Strings.current.interfaceLanguage, listOf("" to tx("Automatique", "Automatic"), "fr" to "Français", "en" to "English"), prefs.uiLang) { prefs.updateUiLang(it) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AppearancePage(prefs: AppPreferences) {
    val metrics = Ls.metrics
    SettingsCard(tx("Thème", "Theme")) {
        SettingRow(tx("Ambiance", "Ambiance"), tx("Fond, textes et couleurs de toute l’application, pour ce profil.", "Background, text and colours of the whole app, for this profile."), first = true, stack = true) {
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val cols = if (maxWidth < 500.dp) 2 else 4
                val w = (maxWidth - 10.dp * (cols - 1)) / cols
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (p in LsPalettes.all) {
                        val c = remember(p) { LsPalettes.colors(p) }
                        val tag = if (p.credit != null) "MIT" else if (p.light) tx("Clair", "Light") else tx("Maison", "House")
                        ThemeCard(p.name, c.bg, c.surface, c.accent, c.text, tag, prefs.paletteId == p.id, { prefs.updatePalette(p.id) }, Modifier.width(w))
                    }
                }
            }
        }
        SettingRow(tx("Couleur d’accent", "Accent colour"), tx("Celle de l’ambiance, ou une autre palette.", "The theme’s own, or another one."), stack = true) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val themeAccent = Color(LsPalettes.byId(prefs.paletteId).accent)
                for ((id, value) in LsAccents.presets) {
                    val name = when (id) {
                        LsAccents.THEME -> tx("Du thème", "Theme’s")
                        "stremio" -> "Violet"
                        "teal" -> "Teal"
                        "amber" -> "Amber"
                        else -> id
                    }
                    AccentOption(name, value?.let { Color(it) } ?: themeAccent, prefs.accent == value) { prefs.updateAccent(value) }
                }
            }
        }
    }
    if (metrics.isTv) Box(Modifier.height(1.dp))
}

@Composable
private fun AccentOption(name: String, color: Color, selected: Boolean, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .ring(LsRings.control(), 12.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape)
            .background(colors.surface)
            .border(if (selected) 2.dp else 1.dp, if (selected) colors.accent else if (i.state.hoverVisible) colors.dim else colors.line2, shape)
            .lsClickable(i, onClick, label = name)
            .height(48.dp)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(14.dp).clip(CircleShape).background(color))
        LsText(name, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
        RadioDot(selected)
    }
}

@Composable
private fun DevicePage(prefs: AppPreferences) {
    val metrics = Ls.metrics
    SettingsCard(tx("Affichage", "Display")) {
        SettingRow(
            tx("Taille de l’interface", "Interface size"),
            tx("Sur la TV : plus petite, tout tient à l’écran ; plus grande, se lit de plus loin.", "On TV: smaller fits more on screen; larger reads from further away."),
            first = true,
        ) {
            SettingSegmented(
                listOf(LsTvWidth.LARGE to tx("Petite", "Small"), LsTvWidth.DEFAULT to tx("Moyenne", "Medium"), LsTvWidth.SMALL to tx("Grande", "Large")),
                prefs.tvWidth,
            ) { prefs.updateTvWidth(it) }
        }
    }
    SettingsCard(tx("À propos", "About")) {
        SettingRow(tx("Version", "Version"), first = true) {
            LsText(LocalAppVersion.current, style = Ls.type.body15.copy(fontWeight = FontWeight.SemiBold), color = Ls.colors.soft)
        }
        LocalRenderInfo.current?.let { render ->
            SettingRow(tx("Rendu graphique", "Graphics rendering")) {
                LsText(render, style = Ls.type.body15.copy(fontWeight = FontWeight.SemiBold), color = Ls.colors.soft)
            }
        }
        SettingRow(tx("Appareil", "Device")) {
            LsText(
                when (metrics.device) {
                    app.laststream.ui.design.LsDevice.Tv -> "Android TV"
                    app.laststream.ui.design.LsDevice.Phone -> "Android"
                    app.laststream.ui.design.LsDevice.Desktop -> tx("Ordinateur", "Computer")
                },
                style = Ls.type.body15.copy(fontWeight = FontWeight.SemiBold), color = Ls.colors.soft,
            )
        }
    }
}

@Composable
private fun AccountPage(profile: Profile?) {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val s = Strings.current
    val colors = Ls.colors
    SettingsCard(s.profile) {
        SettingRow(profile?.name ?: tx("Aucun profil", "No profile"), if (profile?.kid == true) s.kidsProfile else tx("Profil ouvert sur cet appareil", "Profile open on this device"), first = true) {
            LsAvatar(profile?.name ?: "?", profile?.color?.let(::parseHex) ?: colors.accent, size = 44.dp)
        }
        SettingRow(s.switchProfile, tx("Revenir à « Qui regarde ? » sans se déconnecter.", "Back to “Who’s watching?” without signing out.")) {
            LsButton(s.switchProfile, { scope.launch { graph.auth.leaveProfile() } }, kind = LsButtonKind.Ghost, size = app.laststream.ui.design.LsButtonSize.Small)
        }
    }
    SettingsCard(tx("Compte", "Account")) {
        SettingRow(s.signOut, tx("Ferme la session sur cet appareil. Ta bibliothèque reste sur ton compte.", "Ends the session on this device. Your library stays on your account."), first = true) {
            LsButton(s.signOut, { scope.launch { graph.auth.signOut() } }, kind = LsButtonKind.Outline, size = app.laststream.ui.design.LsButtonSize.Small, icon = LsIcons.Logout)
        }
    }
}

/** Couleur #RRGGBB d'un profil. */
internal fun parseHex(hex: String): Color? {
    val h = hex.removePrefix("#")
    if (h.length != 6) return null
    return h.toLongOrNull(16)?.let { Color(0xFF000000 or it) }
}
