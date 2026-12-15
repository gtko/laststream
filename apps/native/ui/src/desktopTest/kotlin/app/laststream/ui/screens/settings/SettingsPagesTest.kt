package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.auth.LoginScreen
import app.laststream.ui.screens.auth.ProfilePickerScreen
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Réglages complets rendus et pilotés (graphe de démonstration) : chaque catégorie, l'éditeur de profil et ses avatars,
 * les services reliés, le foyer, la suppression du compte, l'inscription et l'ajout de profil depuis « Qui regarde ? ».
 */
@OptIn(ExperimentalTestApi::class)
class SettingsPagesTest {
    private fun demo(profileId: String? = "p1"): DemoGraph = DemoGraph().also { g ->
        runBlocking {
            g.auth.signIn("", "")
            profileId?.let { g.auth.openProfile(it) }
        }
    }

    private fun ui(g: DemoGraph, device: LsDevice = LsDevice.Desktop, w: Int = 1440, h: Int = 900, test: ComposeUiTest.() -> Unit, content: @Composable () -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(w, h) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(device) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) { content() }
                }
            }
            settle()
            test()
        }
    }

    private fun ComposeUiTest.settle(ms: Long = 1500) {
        repeat((ms / 100).toInt()) { mainClock.advanceTimeBy(100) }
    }

    private fun clickLabel(label: String) = SemanticsMatcher("clic « $label »") { it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == label }

    /** Clic (action sémantique : marche hors de l'écran visible) sur le n-ième élément qui porte ce texte ou ce libellé. */
    private fun ComposeUiTest.tap(text: String, index: Int = 0) {
        onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))[index].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    private fun ComposeUiTest.type(index: Int, text: String) {
        onAllNodes(hasSetTextAction())[index].performTextInput(text)
        settle(300)
    }

    private fun ComposeUiTest.seen(text: String) = assertTrue(onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().isNotEmpty(), "absent : $text")

    private fun DemoGraph.profiles() = (auth.state.value as AuthState.SignedIn).account.profiles

    @Test fun lectureEtPlusDeReglages() {
        val g = demo()
        val prefs = AppPreferences.of(g.settings)
        ui(g, test = {
            tap("Choisir la source")
            assertEquals(AppPreferences.PlayMode.Choose, prefs.playMode)
            tap("Économie")
            assertEquals("720p", prefs.options.maxResolution.value)
            tap("Plus de réglages")
            tap("Masquer les spoilers")
            assertTrue(prefs.options.hideSpoilers.on)
            tap("Lancer automatiquement après la bande-annonce")
            assertEquals("0", prefs.options.trailerAutoplay.value)
            seen("Mémoire tampon")
        }) { SettingsScreen(SettingsSection.Playback) }
    }

    @Test fun languesEtRegles() {
        val g = demo()
        val prefs = AppPreferences.of(g.settings)
        ui(g, test = {
            seen("Pays")
            tap("Plus de réglages")
            tap("Mode apprentissage")
            assertTrue(prefs.options.learn.on)
            tap("Toujours dans ma langue")
            assertEquals("1", prefs.options.dubOnly.value)
            seen("Animés")
        }) { SettingsScreen(SettingsSection.Languages) }
    }

    @Test fun apparenceAccentPersonnalise() {
        val g = demo()
        val prefs = AppPreferences.of(g.settings)
        ui(g, test = {
            tap("Personnalisé")
            assertEquals(PrefsMapping.CUSTOM, prefs.options.themeId.value)
            onAllNodes(hasSetTextAction())[1].performTextReplacement("#19C3A6")
            settle(300)
            tap("Appliquer")
            assertEquals(0xFF19C3A6, prefs.accent)
        }) { SettingsScreen(SettingsSection.Appearance) }
    }

    @Test fun accueilFamilleAppareil() {
        val g = demo()
        val prefs = AppPreferences.of(g.settings)
        ui(g, test = {
            tap("Accueil")
            seen("Accueil")
            tap("Famille")
            type(1, "1234") // 0 : « Chercher un réglage »
            tap("Définir le code")
            assertTrue(g.profiles().first { it.isMain }.hasPin)
            tap("Cet appareil")
            seen("Version")
            tap("Activé")
            assertEquals("lite", prefs.options.perfMode.value)
        }) { SettingsScreen(SettingsSection.Playback) }
    }

    @Test fun pagesSurTelephone() {
        val g = demo()
        ui(g, LsDevice.Phone, 390, 844, test = {
            tap("Compte")
            seen("Connecté en tant que")
        }) { SettingsScreen(null) }
    }

    @Test fun pagesSurTv() {
        val g = demo()
        ui(g, LsDevice.Tv, 1280, 720, test = {
            tap("Cet appareil")
            seen("Taille de l’interface")
        }) { SettingsScreen(SettingsSection.Device) }
    }

    @Test fun compteModifierUnProfilEtSonAvatar() {
        val g = demo()
        ui(g, test = {
            seen("Profils")
            tap("Modifier", 1)
            seen("Modifier le profil")
            tap("Changer d’avatar")
            seen("Collections")
            seen("Les plus choisis")
            tap("Mario", 1) // la collection (la première « Mario » est la vignette des plus choisis)
            tap("Peach")
            tap("#22c55e")
            tap("Enregistrer")
            val kid = g.profiles().first { it.id == "p2" }
            assertEquals("#22c55e", kid.color)
            assertEquals("col:amiibo-mario:peach", kid.avatar)
        }) { SettingsScreen(SettingsSection.Account) }
    }

    @Test fun compteAjouterPuisSupprimerUnProfil() {
        val g = demo()
        ui(g, test = {
            tap(Strings.current.addProfile)
            tap("Enregistrer")
            seen("Donne un nom au profil.")
            type(0, "Zoé")
            tap(Strings.current.kidsProfile)
            tap("16 ans")
            tap("Version française seulement")
            type(1, "4321")
            tap("Enregistrer")
            val zoe = g.profiles().first { it.name == "Zoé" }
            assertTrue(zoe.kid)
            assertEquals(16, zoe.kidMaxAge)
            assertTrue(g.profiles().first { it.isMain }.hasPin)
            assertEquals(true, runBlocking { g.accounts.prefsOf(zoe.id) }?.langDubOnly)
            tap("Modifier", 2)
            tap("Supprimer")
            tap("Supprimer définitivement")
            assertTrue(g.profiles().none { it.name == "Zoé" })
        }) { SettingsScreen(SettingsSection.Account) }
    }

    @Test fun compteServicesRelieEtFoyer() {
        val g = demo()
        ui(g, test = {
            tap("Relier")
            seen("est relié")
            tap("Synchroniser")
            seen("Synchronisé.")
            tap("Délier")
            seen("Foyer")
        }) { SettingsScreen(SettingsSection.Account) }
    }

    @Test fun compteSuppression() {
        val g = demo()
        ui(g, test = {
            tap("Supprimer")
            tap("Supprimer définitivement")
            seen("Saisis ton mot de passe.")
            type(0, "motdepasse")
            tap("Supprimer définitivement")
            assertEquals(AuthState.SignedOut, g.auth.state.value)
        }) { SettingsScreen(SettingsSection.Account) }
    }

    @Test fun profilEnfantSansAccueil() {
        val g = demo("p2")
        ui(g, test = {
            assertTrue(onAllNodesWithText("Accueil").fetchSemanticsNodes().isEmpty())
            tap("Compte")
            tap("Modifier")
            seen("Modifier le profil")
            tap(Strings.current.back)
        }) { SettingsScreen(SettingsSection.Playback) }
    }

    @Test fun inscriptionAvecInvitation() {
        val g = DemoGraph()
        ui(g, test = {
            tap("J’ai un lien d’invitation")
            seen("Rejoindre Laststream")
            tap(Strings.current.next)
            seen("invalide")
            type(0, "https://app.laststream.app/?invite=abcd1234")
            tap(Strings.current.next)
            seen("Invité par Démo")
            tap("Créer mon compte")
            seen("Nom : 3 à 32 caractères")
            type(0, "camille")
            type(1, "motdepasse")
            tap("Créer mon compte")
            assertTrue(g.auth.state.value is AuthState.SignedIn)
        }) { LoginScreen(g.auth, null, g.accounts) }
    }

    @Test fun ajouterUnProfilDepuisQuiRegarde() {
        val g = demo(null)
        runBlocking { g.accounts.updateProfile("p1", app.laststream.core.model.ProfileDraft(clearPin = true)) }
        val account = (g.auth.state.value as AuthState.SignedIn).account
        ui(g, test = {
            tap(Strings.current.addProfile)
            type(0, "Sam")
            tap("Enregistrer")
            assertTrue(g.profiles().any { it.name == "Sam" })
        }) { ProfilePickerScreen(account, g.auth) }
    }
}
