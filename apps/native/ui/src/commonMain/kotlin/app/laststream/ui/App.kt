package app.laststream.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import app.laststream.core.Platform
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
    val device = platform.lsDevice()
    val scope = rememberCoroutineScope()
    ConfigureImageLoader(imageCacheDir, lowMemory = device == LsDevice.Tv)
    var demoGraph by remember { mutableStateOf<AppGraph?>(if (demo) DemoGraph() else null) }
    val active = demoGraph ?: graph
    val state by active.auth.state.collectAsState()
    // Démo quittée (déconnexion) : retour au compte réel, sauf si l'app a été lancée en mode démo.
    LaunchedEffect(active, state) {
        if (!demo && demoGraph != null && state == AuthState.SignedOut) demoGraph = null
    }
    val profile = (state as? AuthState.SignedIn)?.profile
    val palette = remember(profile?.themeId) { LsPalettes.byId(profile?.themeId) }
    LsTheme(device = device, palette = palette, tvWidth = tvWidth) {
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
