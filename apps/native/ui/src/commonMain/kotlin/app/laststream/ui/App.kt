package app.laststream.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import app.laststream.core.Platform
import app.laststream.ui.design.isTvToggle
import app.laststream.core.demo.DemoGraph
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsPalettes
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.Route
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.shell.AuthGate
import app.laststream.ui.shell.ConfigureImageLoader
import app.laststream.ui.screens.settings.AppPreferences
import app.laststream.ui.screens.settings.CustomPalettes
import kotlinx.coroutines.launch

/** Appareil du design system pour une plateforme. */
fun Platform.lsDevice(): LsDevice = when (this) {
    Platform.AndroidPhone -> LsDevice.Phone
    Platform.AndroidTv -> LsDevice.Tv
    Platform.Desktop -> LsDevice.Desktop
}

/**
 * Racine de l'interface, identique sur Android, Android TV et bureau : chargeur d'images, thème du profil ouvert (ambiance
 * choisie dans les réglages du web), graphe de données, barrière d'authentification puis la coque (rail ou onglets).
 *
 * @param graph graphe réel (`createAppGraph`) ou de démonstration.
 * @param demo démarre en mode démo (`DemoGraph`) ; le bouton « Essayer la démo » de la connexion y mène aussi. Quitter la
 * démo (déconnexion) revient au graphe réel.
 * @param onExit ferme l'app (double Retour sur l'accueil) ; null : Retour ne quitte jamais (bureau).
 * @param systemBack branche le Retour du système (Android : `BackHandler`, pour le Retour reçu sans élément focalisé).
 * @param imageCacheDir dossier du cache disque des images (null : cache mémoire seul).
 * @param tvWidth largeur logique de l'interface TV (réglage « Taille de l'interface » du web).
 * @param initialRoute page ouverte à l'arrivée dans l'app (lien profond, tests) ; l'accueil reste sous elle.
 */
@Composable
fun App(
    platform: Platform,
    graph: AppGraph,
    demo: Boolean = false,
    onExit: (() -> Unit)? = null,
    systemBack: @Composable (onBack: () -> Unit) -> Unit = {},
    imageCacheDir: String? = null,
    tvWidth: Int = LsTvWidth.DEFAULT,
    initialRoute: Route = Route.Home,
) {
    val platformDevice = platform.lsDevice()
    val scope = rememberCoroutineScope()
    ConfigureImageLoader(imageCacheDir, lowMemory = platformDevice == LsDevice.Tv)
    var demoGraph by remember { mutableStateOf<AppGraph?>(if (demo) DemoGraph() else null) }
    val active = demoGraph ?: graph
    val state by active.auth.state.collectAsState()
    // Démo quittée (déconnexion) : retour au compte réel, sauf si l'app a été lancée en mode démo.
    LaunchedEffect(active, state) {
        if (!demo && demoGraph != null && state == AuthState.SignedOut) demoGraph = null
    }
    val profile = (state as? AuthState.SignedIn)?.profile
    // Réglages de l'appareil et du profil (thème, accent, taille TV, langue) : rechargés à l'ouverture du profil.
    val prefs = remember(active) { AppPreferences.of(active.settings) }
    val device = prefs.deviceFor(platformDevice)
    LaunchedEffect(prefs, profile?.id) {
        prefs.load(profile?.id)
        // Réglages du profil synchronisés avec le compte (comme le web) : relus à l'ouverture, renvoyés à chaque changement.
        prefs.bind(active.accounts, scope)
        prefs.pull()
    }
    val paletteId = prefs.paletteId.takeIf { prefs.profileId != null && it != LsPalettes.DEFAULT_ID } ?: profile?.themeId
    val palette = remember(paletteId, prefs.customPalettes) { CustomPalettes.find(paletteId, prefs.customPalettes) }
    // Taille de l'interface TV : réglage de l'appareil s'il existe, sinon celle passée par la plateforme.
    val width = if (active.settings.get(AppPreferences.TV_WIDTH) != null) prefs.tvWidth else tvWidth
    // La langue de l'interface n'est pas observable dans Strings : on recompose tout quand elle change.
    key(prefs.uiLang) {
    TvToggleKey(platformDevice, prefs) {
    // Mode économie (Réglages › Cet appareil) : automatique = selon l'appareil (TV), sinon le choix.
    LsTheme(device = device, palette = palette, accent = prefs.accent, lite = prefs.lite(device == LsDevice.Tv), tvWidth = width) {
        CompositionLocalProvider(LocalAppGraph provides active) {
            AuthGate(
                active,
                onDemo = if (demoGraph == null) ({
                    // Graphe de démonstration connecté d'office (sans réseau) : on arrive sur « Qui regarde ? ».
                    scope.launch {
                        val g = DemoGraph()
                        g.auth.signIn("", "")
                        demoGraph = g
                    }
                }) else null,
                onExit = onExit,
                systemBack = systemBack,
                initialRoute = initialRoute,
            )
        }
    }
    }
    }
}

/** Ctrl+Alt+T sur un ordinateur : bascule l'interface TV (device.ts du web), d'où que soit le focus. */
@Composable
private fun TvToggleKey(platform: LsDevice, prefs: AppPreferences, content: @Composable () -> Unit) {
    val handler = Modifier.onPreviewKeyEvent { e -> toggleTvUi(platform, prefs, e) }
    Box(if (platform == LsDevice.Desktop) handler else Modifier) { content() }
}

/** Applique Ctrl+Alt+T : vrai si la touche a basculé l'interface TV (ordinateur seulement). */
internal fun toggleTvUi(platform: LsDevice, prefs: AppPreferences, e: KeyEvent): Boolean {
    if (platform != LsDevice.Desktop || !e.isTvToggle()) return false
    prefs.updateTvUi(!prefs.tvUi)
    return true
}
