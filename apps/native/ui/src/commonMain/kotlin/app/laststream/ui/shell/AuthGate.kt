package app.laststream.ui.shell

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AuthState
import app.laststream.ui.nav.Route
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsMotion
import app.laststream.ui.screens.auth.LoginScreen
import app.laststream.ui.screens.auth.ProfilePickerScreen
import app.laststream.ui.screens.auth.SplashScreen
import kotlinx.coroutines.CancellationException

/** Écran que montre la barrière d'authentification. */
private sealed interface Gate {
    data object Splash : Gate
    data object Login : Gate
    data object Picker : Gate
    data class Content(val profileId: String) : Gate
}

/**
 * Barrière d'authentification (auth-ui.ts `route`) : session en cours de lecture → démarrage (« Réessayer » si le serveur
 * ne répond pas) ; déconnecté → connexion ; connecté sans profil → « Qui regarde ? » (jamais pour une session verrouillée
 * sur un profil invité) ; sinon l'app. La coque est recréée à chaque profil (pile, données et focus repartent de zéro).
 */
@Composable
fun AuthGate(
    graph: AppGraph,
    onDemo: (() -> Unit)?,
    onExit: (() -> Unit)?,
    systemBack: @Composable (onBack: () -> Unit) -> Unit,
    initialRoute: Route = Route.Home,
) {
    val state by graph.auth.state.collectAsState()
    var failed by remember(graph) { mutableStateOf(false) }
    var attempt by remember(graph) { mutableIntStateOf(0) }
    LaunchedEffect(graph, attempt) {
        failed = false
        try {
            graph.auth.restore()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            failed = true
        }
    }
    val s = state
    // Session verrouillée sans profil désigné : le premier (et seul) profil du foyer est ouvert d'office.
    LaunchedEffect(s) {
        if (s is AuthState.SignedIn && s.profile == null && s.account.locked) {
            s.account.profiles.firstOrNull()?.let { runCatching { graph.auth.selectProfile(it.id) } }
        }
    }
    val gate = when (s) {
        AuthState.Unknown -> Gate.Splash
        AuthState.SignedOut -> Gate.Login
        is AuthState.SignedIn -> s.profile?.let { Gate.Content(it.id) } ?: if (s.account.locked) Gate.Splash else Gate.Picker
    }
    val reduced = LocalLsPerf.current.reducedMotion
    AnimatedContent(
        gate,
        transitionSpec = {
            fadeIn(LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = reduced)) togetherWith
                fadeOut(LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = reduced))
        },
        label = "gate",
    ) { g ->
        when (g) {
            Gate.Splash -> SplashScreen(failed && s == AuthState.Unknown) { attempt++ }
            Gate.Login -> LoginScreen(graph.auth, onDemo, graph.accounts)
            Gate.Picker -> (s as? AuthState.SignedIn)?.let { ProfilePickerScreen(it.account, graph.auth) }
            is Gate.Content -> {
                val signed = s as? AuthState.SignedIn
                val profile = signed?.profile
                if (signed != null && profile != null && profile.id == g.profileId) {
                    key(g.profileId) { MainShell(signed.account, profile, onExit, systemBack, initialRoute) }
                }
            }
        }
    }
}
