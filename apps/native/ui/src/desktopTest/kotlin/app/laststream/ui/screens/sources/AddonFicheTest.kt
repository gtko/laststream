package app.laststream.ui.screens.sources

import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonSource
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.AddonVideo
import app.laststream.core.model.MediaType
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.StreamSource
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class AddonFicheTest {
    private val fr = SourcesText.of("fr")
    private val en = SourcesText.of("en")
    private val title = AddonTitle(
        AddonRef("https://www.addon.one/tok3n", "series", "s1"), "Série", MediaType.Series, year = 2001, runtime = "24 min",
        genres = listOf("A", "B", "C", "D"), videos = listOf(AddonVideo("e1", "", 1, 1)),
    )

    @Test
    fun nomDeLExtensionSansJeton() {
        val entries = listOf(SourceEntry.Addon(AddonSource("k", "Mon addon", "stremio://addon.one/tok3n/manifest.json")))
        assertEquals("Mon addon", AddonFicheText.addonName(title.ref.base, entries))
        assertEquals("addon.one", AddonFicheText.addonName(title.ref.base, emptyList()))
        assertEquals("", AddonFicheText.addonName("pas une adresse", entries))
    }

    @Test
    fun ligneDeMetaEtEpisodes() {
        assertEquals("2001 · Série · 24 min · A · B · C", AddonFicheText.metaLine(title, fr))
        assertEquals("Movie", AddonFicheText.metaLine(title.copy(mediaType = MediaType.Movie, year = null, runtime = null, genres = emptyList()), en))
        assertEquals("Épisode 3", fr.episode(3, ""))
        assertEquals("3. Pilote", fr.episode(3, "Pilote"))
        assertEquals("Bonus", fr.episode(null, "Bonus"))
        assertEquals("Bonus", fr.season(0))
        assertEquals("Season 2", en.season(2))
    }

    @Test
    fun lectureSeulementAvecDesFlux() {
        val ep = title.videos.first()
        assertNull(AddonFichePlay.handoff(title, ep, emptyList()))
        val req = AddonFichePlay.handoff(title, ep, listOf(StreamSource("s", "S", "https://cdn/x.mkv", "One")))!!
        assertEquals(1, req.season)
        assertEquals(1, req.episode)
        assertEquals("Série", req.title.title)
    }
}
