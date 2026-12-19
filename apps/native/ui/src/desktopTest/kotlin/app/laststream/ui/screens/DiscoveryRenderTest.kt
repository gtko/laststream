package app.laststream.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CivilDate
import app.laststream.core.model.Collections
import app.laststream.core.model.PickFilters
import app.laststream.core.model.SceneCatalog
import app.laststream.ui.design.InputMode
import app.laststream.ui.design.InputModeState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.home.HomeScreen
import app.laststream.ui.screens.tonight.PickSelection
import app.laststream.ui.shell.DiscoveryPage
import app.laststream.ui.shell.ProfileMenuDiscovery
import kotlinx.coroutines.runBlocking
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * Pages de la découverte rendues sur les données de démonstration (TV 1280×720, bureau 1440×900, téléphone 390×844),
 * avec quelques gestes (pastilles, boutons, cartes) ; captures dans apps/native/ui/build/screens/.
 */
@OptIn(ExperimentalTestApi::class)
class DiscoveryRenderTest {
    private val out = File(System.getProperty("gallery.out") ?: "build/gallery").resolveSibling("screens").apply { mkdirs() }

    private enum class Dev(val w: Int, val h: Int, val device: LsDevice, val tag: String) {
        Tv(1280, 720, LsDevice.Tv, "tv-1280x720"),
        Desktop(1440, 900, LsDevice.Desktop, "bureau-1440x900"),
        Mobile(390, 844, LsDevice.Phone, "mobile-390x844"),
        /** Bureau très haut : tout l'accueil est composé, jusqu'aux raccourcis de fin. */
        Tall(1440, 7000, LsDevice.Desktop, "bureau-1440x7000"),
    }

    private val nav = FakeNavigator()

    private fun ComposeUiTest.settle(ms: Long = 1500) = repeat((ms / 100).toInt()) {
        mainClock.advanceTimeBy(100)
        Thread.sleep(20)
    }

    /** Clique sur le premier nœud cliquable portant [text], puis laisse l'écran se mettre à jour. */
    private fun ComposeUiTest.tap(text: String, substring: Boolean = false) = tapOn(hasText(text, substring = substring))

    private fun ComposeUiTest.tapOn(matcher: SemanticsMatcher) {
        if (onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()) onAllNodes(matcher)[0].performClick()
        settle(600)
    }

    private val demoTitles by lazy { runBlocking { DemoGraph().tonight.deck(PickFilters(), CivilDate(2026, 12, 15)) }.map { it.title.title }.toSet() }
    private val demoCard = SemanticsMatcher("carte de démo") { n -> n.config.getOrNull(SemanticsProperties.ContentDescription)?.any { it in demoTitles } == true }

    private fun render(name: String, dev: Dev, actions: ComposeUiTest.() -> Unit = {}, content: @Composable () -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(dev.w, dev.h) {
            mainClock.autoAdvance = false
            setContent {
                val input = if (dev == Dev.Tv) InputModeState(InputMode.Remote) else null
                LsTheme(dev.device, tvWidth = LsTvWidth.SMALL, inputMode = input) {
                    CompositionLocalProvider(LocalAppGraph provides ScreenGraph(null), LocalNavigator provides nav) { content() }
                }
            }
            settle()
            actions()
            val file = File(out, "$name-${dev.tag}.png")
            ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", file)
            assertTrue(file.length() > 0, "capture vide : $file")
        }
    }

    /** Textes et descriptions affichés (message d'échec). */
    private fun ComposeUiTest.shown(): List<String> = onAllNodes(SemanticsMatcher("tout") { true }).fetchSemanticsNodes().flatMap { n ->
        n.config.getOrNull(SemanticsProperties.Text)?.map { it.text }.orEmpty() + n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
    }

    private fun page(route: Route): @Composable () -> Unit = { DiscoveryPage(route) }

    // ---------- Ce soir ? ----------
    @Test fun ceSoirTv() = render("ce-soir", Dev.Tv, content = page(Route.Pick()))
    @Test fun ceSoirMobile() = render("ce-soir", Dev.Mobile, content = page(Route.Pick()))

    @Test fun ceSoirBureau() = render("ce-soir", Dev.Desktop, {
        PickSelection.filters = PickFilters()
        tap("Un autre")
        tap("Séries")
        tap("Selon l’heure")
        tap("Garder ou passer")
        assertTrue(nav.history.contains(Route.Pick("swipe")))
    }, page(Route.Pick()))

    @Test fun swipeBureau() = render("swipe", Dev.Desktop, {
        repeat(4) { tap("Garder") }
        repeat(12) { tap("Passer") }
        tap("Les départager")
        assertTrue(nav.history.contains(Route.Pick("duel")))
    }, page(Route.Pick("swipe")))

    @Test fun ensembleBureau() = render("ensemble", Dev.Desktop, {
        repeat(3) { tap("Garder") }
        tap("Terminer la séance")
    }, page(Route.Pick("ensemble")))

    /** Carte d'un titre quelconque de la démo (la pile du duel dépend des choix laissés par les autres tests). */
    private val allDemoTitles by lazy { runBlocking { DemoGraph().catalog.trending() }.map { it.title }.toSet() + demoTitles }
    private val anyDemoTitle = SemanticsMatcher("titre de démo") { n ->
        n.config.getOrNull(SemanticsProperties.ContentDescription)?.any { it in allDemoTitles } == true ||
            n.config.getOrNull(SemanticsProperties.Text)?.any { it.text in allDemoTitles } == true
    }

    @Test fun duelBureau() = duelFromCleanDeck()

    private fun duelFromCleanDeck() {
        PickSelection.filters = PickFilters()
        PickSelection.kept = emptyList()
        render("duel", Dev.Desktop, {
        // Jusqu'au bout du duel (une manche par paire), puis le choix final et « Rejouer ».
        repeat(16) { if (onAllNodes(hasText("Rejouer", ignoreCase = true)).fetchSemanticsNodes().isEmpty()) tapOn(anyDemoTitle) }
        assertTrue(onAllNodes(hasText("Rejouer", ignoreCase = true)).fetchSemanticsNodes().isNotEmpty(), "fin du duel atteinte : ${shown()}")
        tap("Lire maintenant")
        tap("Ouvrir la fiche")
        tap("Rejouer")
        }, page(Route.Pick("duel")))
    }

    // ---------- Scènes cultes ----------
    @Test fun scenesTv() = render("scenes", Dev.Tv, content = page(Route.Scenes()))
    @Test fun scenesMobile() = render("scenes", Dev.Mobile, content = page(Route.Scenes()))

    @Test fun sceneOuverteBureau() = render("scene", Dev.Desktop, {
        settle(800)
        tap("Lire la scène")
        settle(800)
    }, page(Route.Scenes(SceneCatalog.ALL.first().id)))

    // ---------- Découvrir, collections, personnes, services ----------
    @Test fun decouvrirBureau() = render("decouvrir", Dev.Desktop, {
        tap("Animation")
        tap("Afficher plus")
        tap("Pas d’idée", substring = true)
    }, page(Route.Discover))

    @Test fun decouvrirMobile() = render("decouvrir", Dev.Mobile, content = page(Route.Discover))
    @Test fun collectionsBureau() = render("collections", Dev.Desktop, { tap("Sagas") }, page(Route.Collections()))
    @Test fun collectionsTv() = render("collections", Dev.Tv, content = page(Route.Collections(Collections.SAGAS_CATEGORY)))
    @Test fun dossierBureau() = render("dossier", Dev.Desktop, content = page(Route.Folder(Collections.catalog.first().folders.first().id)))
    @Test fun personneBureau() = render("personne", Dev.Desktop, { tap("Lire la suite"); tap("Suivre") }, page(Route.Person("p-levy")))
    @Test fun personneMobile() = render("personne", Dev.Mobile, content = page(Route.Person("p-levy")))
    @Test fun servicesBureau() = render("services", Dev.Desktop, content = page(Route.Services))
    @Test fun serviceBureau() = render("service", Dev.Desktop, { tap("Séries") }, page(Route.Service("netflix")))

    // ---------- Statistiques, rétrospective, goût, calendrier ----------
    @Test fun statistiquesBureau() = render("statistiques", Dev.Desktop, content = page(Route.Stats))
    @Test fun statistiquesMobile() = render("statistiques", Dev.Mobile, content = page(Route.Stats))

    @Test fun retrospectiveBureau() = render("retrospective", Dev.Desktop, {
        repeat(9) { tap("Suivant") }
        tap("Synthèse")
        tap("Précédent")
    }, page(Route.Retro(2026)))

    @Test fun gout() = render("gout", Dev.Desktop, content = page(Route.Taste))
    @Test fun calendrierBureau() = render("calendrier", Dev.Desktop, { tap("Films"); tap("Suivant") }, page(Route.Calendar))
    @Test fun calendrierTv() = render("calendrier", Dev.Tv, content = page(Route.Calendar))

    // ---------- Accueil éditorialisé et menu du profil ----------
    @Test fun accueilBureau() = render("accueil-editorial", Dev.Desktop, content = { HomeScreen() })

    @Test fun accueilComplet() = render("accueil-complet", Dev.Tall, {
        // Sélection de la semaine, scènes du jour, frise des sorties, services, collections : tout est composé.
        val before = nav.history.size
        // Rangées de collections du jour en fin d'accueil (rotatingRows du web, hors services, qui ont leur propre rangée
        // plus haut) : on vise la dernière tuile de dossier cliquable.
        val folders = Collections.catalog.filter { it.id != Collections.SERVICES_CATEGORY }.flatMap { c -> c.folders.map { it.title } }.toSet()
        val folderTile = SemanticsMatcher("tuile de collection") { n ->
            (n.config.getOrNull(SemanticsProperties.Text)?.map { it.text }.orEmpty() + n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty())
                .any { it in folders }
        }
        val tiles = onAllNodes(androidx.compose.ui.test.hasClickAction() and folderTile)
        assertTrue(tiles.fetchSemanticsNodes().isNotEmpty(), "tuiles de collections absentes : ${shown().takeLast(60)}")
        tiles[tiles.fetchSemanticsNodes().lastIndex].performClick()
        settle(600)
        assertTrue(nav.history.size > before, "raccourcis de fin d'accueil cliquables : ${nav.history} ; ${shown().takeLast(60)}")
    }, { HomeScreen() })

    @Test fun menuDuProfil() = render("menu-profil", Dev.Desktop, { tap("Statistiques"); tap("Calendrier") }) {
        androidx.compose.foundation.layout.Column { ProfileMenuDiscovery {} }
    }
}
