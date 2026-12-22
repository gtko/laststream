package app.laststream.core.faces

import app.laststream.core.data.FaceCharacters
import app.laststream.core.model.faces.AniCharacter
import app.laststream.core.model.faces.CharNames
import app.laststream.core.model.faces.CharTitle
import app.laststream.core.model.faces.FaceTitle
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Noms des personnages, choix du wiki, des pages et des images (web : faces/charRefs.ts). */
class CharNamesTest {
    @Test
    fun nomsDesPersonnages() {
        assertEquals(listOf("Aang"), CharNames.characterNames("Aang (voice)"))
        assertEquals(listOf("Ben Grimm", "The Thing"), CharNames.characterNames("Ben Grimm / The Thing"))
        assertEquals(emptyList(), CharNames.characterNames("Himself"))
        assertEquals(listOf("Woody"), CharNames.characterNames("Woody [voix] ; Narrator"))
    }

    @Test
    fun memeNom() {
        assertTrue(CharNames.sameName("Monkey D. Luffy", "Luffy Monkey"))
        assertTrue(CharNames.sameName("Élise", "elise"))
        assertFalse(CharNames.sameName("Zoro", "Sanji"))
        assertEquals("eaoucn", CharNames.fold("ÉàÔüçñ"))
    }

    @Test
    fun wikisAEssayer() {
        val marvel = CharNames.wikiCandidates(CharTitle("movie:1", "The Fantastic Four: First Steps", companies = listOf("Marvel Studios")))
        assertEquals("marvel", marvel.first())
        val avatar = CharNames.wikiCandidates(CharTitle("tv:2", "Avatar: The Last Airbender", companies = listOf("Nickelodeon Animation Studio")))
        assertEquals("avatar", avatar.first())
        assertTrue("nickelodeon" in avatar)
        assertTrue(avatar.size <= 5)
    }

    @Test
    fun pageEtImages() {
        assertEquals("Ben Grimm (Earth-828)", CharNames.pickPage(listOf("Fantastic Four Vol 1 1", "Fantastic Four", "Ben Grimm (Earth-828)/Gallery"), "Ben Grimm", "Fantastic Four"))
        assertNull(CharNames.pickPage(listOf("Other"), "Ben", "X"))
        val files = listOf("Ben Grimm logo.png", "Ben Grimm from First Steps.jpg", "Ben Grimm 2.png", "Map.jpg", "Ben Grimm.gif")
        val chosen = CharNames.pickFiles(files, "Main.jpg", "Ben Grimm", "Ben Grimm (Earth-828)", "First Steps")
        assertEquals(listOf("Main.jpg", "Ben Grimm from First Steps.jpg", "Ben Grimm 2.png"), chosen)
    }

    @Test
    fun imageAniList() {
        val nodes = listOf(
            AniCharacter(listOf("Zoro Roronoa"), "https://s4.anilist.co/zoro.jpg"),
            AniCharacter(listOf("Luffy"), "https://s4.anilist.co/default.jpg"),
            AniCharacter(listOf("Nami"), "https://evil.example/nami.jpg"),
        )
        assertEquals("https://s4.anilist.co/zoro.jpg", CharNames.anilistImage(nodes, listOf("Roronoa Zoro")))
        assertNull(CharNames.anilistImage(nodes, listOf("Luffy")))
        assertNull(CharNames.anilistImage(nodes, listOf("Nami")))
    }

    @Test
    fun clesEtTitre() {
        val key = CharNames.key("12", listOf("Ben", "Thing"))
        assertTrue(CharNames.isKey(key) && FaceCharacters.isCharacter(key) && !CharNames.isKey("12"))
        val en = Json.parseToJsonElement(
            """{"name":"One Piece","original_name":"ワンピース","original_language":"ja","origin_country":["JP"],"networks":[{"name":"Fuji TV"}],"production_companies":[{"name":"Toei Animation"}]}""",
        ).jsonObject
        val info = FaceCharacters.info(FaceTitle("tv", "37854", animated = true, name = "One Piece", companies = listOf("X")), en)
        assertEquals(CharTitle("tv:37854", "One Piece", "ワンピース", listOf("X", "Toei Animation", "Fuji TV"), animated = true, anime = true), info)
        val live = FaceCharacters.info(FaceTitle("movie", "1", name = "Les 4 Fantastiques"), null)
        assertEquals("Les 4 Fantastiques", live.english)
        assertFalse(live.anime)
    }
}
