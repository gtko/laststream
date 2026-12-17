package app.laststream.ui.screens.home

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.Settings
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private class MapSettings : Settings {
    val map = mutableMapOf<String, String>()
    override fun get(key: String): String? = map[key]
    override fun set(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

@OptIn(ExperimentalTestApi::class)
class HomeLayoutCustomTest {
    private val movie = TitleSummary("1", MediaType.Movie, "Dune", year = 2021, overview = "Science-fiction sur Arrakis.")
    private val series = TitleSummary("2", MediaType.Series, "Severance", year = 2022, overview = "Thriller au bureau.")

    private fun ComposeUiTest.settle(ms: Long = 350) {
        repeat((ms / 50).toInt().coerceAtLeast(1)) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
        }
    }

    private fun ComposeUiTest.hasText(text: String) =
        onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun homeLayoutEngineReordersHidesAddsRemovesAndFilters() {
        val avail = listOf("continue", "trending", "top10")
        val initial = HomeLayoutConfig()
        assertEquals(avail, HomeLayoutEngine.fullOrder(initial, avail))
        assertEquals(avail, HomeLayoutEngine.visibleOrder(initial, avail))

        // Déplacer vers le haut / bas
        val movedDown = HomeLayoutEngine.moveRow(initial, avail, "continue", 1)
        assertEquals(listOf("trending", "continue", "top10"), HomeLayoutEngine.visibleOrder(movedDown, avail))
        val movedUp = HomeLayoutEngine.moveRow(movedDown, avail, "continue", -1)
        assertEquals(avail, HomeLayoutEngine.visibleOrder(movedUp, avail))
        assertEquals(initial, HomeLayoutEngine.moveRow(initial, avail, "continue", -1))
        assertEquals(initial, HomeLayoutEngine.moveRow(initial, avail, "continue", 0))
        assertEquals(initial, HomeLayoutEngine.moveRow(initial, avail, "unknown", 1))

        // Masquer / afficher
        val hidden = HomeLayoutEngine.setRowHidden(initial, "trending", true)
        assertEquals(listOf("continue", "top10"), HomeLayoutEngine.visibleOrder(hidden, avail))
        val shown = HomeLayoutEngine.setRowHidden(hidden, "trending", false)
        assertEquals(avail, HomeLayoutEngine.visibleOrder(shown, avail))

        // Rangée personnalisée : ajout, collision id, suppression, limite
        val added = HomeLayoutEngine.addCustomRow(initial, "Soirée SF", CustomRowKind.Genre, "Arrakis", MediaType.Movie, idSeed = 1)
        assertEquals(1, added.customRows.size)
        assertEquals("custom:1", added.customRows.first().id)
        val addedCollision = HomeLayoutEngine.addCustomRow(added, "Thrillers", CustomRowKind.Keyword, "bureau", idSeed = 1)
        assertEquals("custom:2", addedCollision.customRows[1].id)
        assertEquals(added, HomeLayoutEngine.addCustomRow(added, "   ", CustomRowKind.Service, "netflix"))

        var capped = initial
        repeat(HomeLayoutEngine.MAX_CUSTOM_ROWS + 3) { i ->
            capped = HomeLayoutEngine.addCustomRow(capped, "Row $i", CustomRowKind.Service, "q$i", idSeed = i)
        }
        assertEquals(HomeLayoutEngine.MAX_CUSTOM_ROWS, capped.customRows.size)

        val built = HomeLayoutEngine.buildCustomHomeRow(added.customRows.first(), listOf(movie, series, movie))
        assertEquals(listOf(movie), built.items)

        val removed = HomeLayoutEngine.removeCustomRow(added, "custom:1")
        assertTrue(removed.customRows.isEmpty())

        // Filtres rapides et titres masqués
        val pool = listOf(movie, series)
        assertEquals(pool, HomeLayoutEngine.filterTitles(pool, HomeQuickFilter.All))
        assertEquals(listOf(movie), HomeLayoutEngine.filterTitles(pool, HomeQuickFilter.Movies))
        assertEquals(listOf(series), HomeLayoutEngine.filterTitles(pool, HomeQuickFilter.Series))
        assertEquals(listOf(movie), HomeLayoutEngine.filterTitles(pool, HomeQuickFilter.Offline, offlineKeys = setOf("movie:1")))
        assertEquals(listOf(series), HomeLayoutEngine.filterTitles(pool, HomeQuickFilter.All, hiddenKeys = setOf("movie:1")))

        val withFilter = HomeLayoutEngine.setQuickFilter(initial, HomeQuickFilter.Movies)
        assertEquals(HomeQuickFilter.Movies, withFilter.quickFilter)
        assertEquals(HomeLayoutConfig(), HomeLayoutEngine.reset())
    }

    @Test
    fun homeLayoutStorePersistsPerProfileAndHandlesCorruptedJson() {
        val settings = MapSettings()
        val storeA = HomeLayoutStore(settings, "p1")
        val storeB = HomeLayoutStore(settings, "p2")

        assertEquals(HomeLayoutConfig(), storeA.load())
        val cfg = HomeLayoutEngine.addCustomRow(
            HomeLayoutEngine.setQuickFilter(HomeLayoutConfig(order = listOf("top10", "trending"), hidden = setOf("later")), HomeQuickFilter.Series),
            "SF",
            CustomRowKind.Genre,
            "sci-fi",
        )
        storeA.save(cfg)
        assertEquals(cfg, storeA.load())
        assertEquals(HomeLayoutConfig(), storeB.load())

        settings.set("laststream.homelayout.p1", "{invalid-json")
        assertEquals(HomeLayoutConfig(), storeA.load())
    }

    @Test
    fun quickFilterBarAndCustomizeSheetWorkEndToEnd() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        var config by mutableStateOf(HomeLayoutConfig())
        var sheetVisible by mutableStateOf(false)
        val available = listOf("continue", "trending", "top10")
        val labels = mapOf("continue" to "Reprendre", "trending" to "Tendances", "top10" to "Top 10")

        setContent {
            LsTheme(LsDevice.Desktop) {
                HomeQuickFilterBar(
                    active = config.quickFilter,
                    onSelect = { config = HomeLayoutEngine.setQuickFilter(config, it) },
                    showCustomize = true,
                    onOpenCustomize = { sheetVisible = true },
                )
                HomeCustomizeSheet(
                    visible = sheetVisible,
                    config = config,
                    availableIds = available,
                    rowLabels = labels,
                    onUpdate = { config = it },
                    onDismiss = { sheetVisible = false },
                )
            }
        }
        settle(200)

        onAllNodesWithText("Films").onFirst().performClick()
        settle(150)
        assertEquals(HomeQuickFilter.Movies, config.quickFilter)

        onAllNodesWithText("Personnaliser").onFirst().performClick()
        settle(400)
        assertTrue(hasText("Personnaliser l’accueil"))

        // Descendre la première rangée ("Reprendre")
        onAllNodesWithText("Descendre").onFirst().performClick()
        settle(200)
        assertEquals(listOf("trending", "continue", "top10"), HomeLayoutEngine.visibleOrder(config, available))

        // Masquer la première rangée visible ("Tendances") puis la réafficher
        onAllNodesWithText("Masquer").onFirst().performClick()
        settle(200)
        assertTrue("trending" in config.hidden)
        onAllNodesWithText("Tendances").onFirst().performClick()
        settle(200)
        assertFalse("trending" in config.hidden)

        // Créer une rangée personnalisée
        onAllNodesWithText("Mot-clé").onFirst().performClick()
        val fields = onAllNodes(hasSetTextAction())
        fields[0].performTextInput("Soirée SF")
        fields[1].performTextInput("Arrakis")
        settle(150)
        onAllNodesWithText("Ajouter la rangée").onFirst().performClick()
        settle(200)
        assertEquals(1, config.customRows.size)
        assertEquals("Soirée SF", config.customRows.first().title)

        // Supprimer la rangée personnalisée
        onAllNodesWithText("Supprimer").onFirst().performClick()
        settle(200)
        assertTrue(config.customRows.isEmpty())

        // Réinitialiser et fermer
        onAllNodesWithText("Réinitialiser").onFirst().performClick()
        settle(150)
        onAllNodesWithText("Terminé").onFirst().performClick()
        settle(400)
        assertFalse(sheetVisible)
    }
}
