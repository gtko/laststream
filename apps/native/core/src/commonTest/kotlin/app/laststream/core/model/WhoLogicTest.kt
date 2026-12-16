package app.laststream.core.model

import app.laststream.core.sources.WhoAiMapper
import io.kotest.property.Arb
import io.kotest.property.arbitrary.float
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WhoLogicTest {
    @Test
    fun detectionTitreAnimation() {
        val liveCast = listOf(
            CastMember("1", "Keanu Reeves", "Neo", "https://img/1.jpg"),
            CastMember("2", "Carrie-Anne Moss", "Trinity", "https://img/2.jpg"),
            CastMember("3", "Laurence Fishburne", "Morpheus", "https://img/3.jpg"),
        )
        assertFalse(WhoLogic.isAnimatedTitle(listOf("Action", "Sci-Fi"), liveCast))
        assertTrue(WhoLogic.isAnimatedTitle(listOf("Animation", "Comédie"), liveCast))
        assertTrue(WhoLogic.isAnimatedTitle(listOf("16"), liveCast))
        // Exception live-action (Tears of Steel, Blender)
        assertFalse(WhoLogic.isAnimatedTitle(listOf("Animation"), liveCast, titleKey = "movie:133701"))

        val voiceCast = listOf(
            CastMember("1", "Zach Tyler", "Aang (voice)", "https://img/1.jpg"),
            CastMember("2", "Mae Whitman", "Katara (voix)", "https://img/2.jpg"),
            CastMember("3", "Jack De Sena", "Sokka", "https://img/3.jpg"),
        )
        assertTrue(WhoLogic.isAnimatedTitle(emptyList(), voiceCast))
    }

    @Test
    fun filtrageCastingAvecPhoto() {
        val cast = listOf(
            CastMember("1", "A", "Role", "https://img/1.jpg"),
            CastMember("2", "B", "Role", null),
            CastMember("3", "C", "Role", ""),
            CastMember("", "D", "Role", "https://img/4.jpg"),
        )
        assertEquals(listOf("1"), WhoLogic.filterPhotoCast(cast).map { it.id })
    }

    @Test
    fun flipBox180EtFusionDroitRetourne() {
        val box = FaceBox(0.1f, 0.2f, 0.3f, 0.4f)
        val flipped = WhoLogic.flipBox180(box)
        assertEquals(0.6f, flipped.x, 1e-4f)
        assertEquals(0.4f, flipped.y, 1e-4f)
        assertEquals(0.3f, flipped.w, 1e-4f)
        assertEquals(0.4f, flipped.h, 1e-4f)

        // Même visage vu droit (0.6) et retourné (0.85) : le retourné l'emporte.
        val upright = listOf(DetectedFace(box, upsideDown = false, confidence = 0.6f))
        val upsideRaw = listOf(
            DetectedFace(flipped, upsideDown = false, confidence = 0.85f),
            DetectedFace(FaceBox(0.05f, 0.05f, 0.15f, 0.2f), upsideDown = false, confidence = 0.7f),
        )
        val merged = WhoLogic.mergeUprightAndFlipped(upright, upsideRaw)
        assertEquals(2, merged.size)
        assertTrue(merged[0].upsideDown)
        assertEquals(0.85f, merged[0].confidence)
        assertTrue(merged[1].upsideDown)
        assertTrue(merged[0].box.x <= merged[1].box.x)

        // En cas d'égalité de score, le visage droit prime (parité turned.ts).
        val tie = WhoLogic.mergeUprightAndFlipped(
            listOf(DetectedFace(box, confidence = 0.8f)),
            listOf(DetectedFace(flipped, confidence = 0.8f)),
        )
        assertEquals(1, tie.size)
        assertFalse(tie.first().upsideDown)
    }

    @Test
    fun aidesTexteEtDataUrl() {
        assertEquals("Aang", WhoLogic.characterName("Aang (voice)"))
        assertEquals("Katara", WhoLogic.characterName("Katara [voix]"))
        assertEquals("Gemini 4 Hydrogen", WhoLogic.formatModelName("google/gemini-4-hydrogen"))
        val url = WhoLogic.toJpegDataUrl(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte()))
        assertTrue(url.startsWith("data:image/jpeg;base64,"))
    }

    @Test
    fun proprieteFlipBox180EstUneInvolution() = runTest {
        checkAll(
            Arb.float(0f, 0.5f, includeNaNs = false),
            Arb.float(0f, 0.5f, includeNaNs = false),
            Arb.float(0.01f, 0.45f, includeNaNs = false),
            Arb.float(0.01f, 0.45f, includeNaNs = false),
        ) { x, y, w, h ->
            val b = FaceBox(x, y, w, h)
            val back = WhoLogic.flipBox180(WhoLogic.flipBox180(b))
            assertTrue(abs(back.x - b.x) < 1e-4f)
            assertTrue(abs(back.y - b.y) < 1e-4f)
            assertTrue(abs(back.w - b.w) < 1e-4f)
            assertTrue(abs(back.h - b.h) < 1e-4f)
        }
    }

    @Test
    fun proprieteMergeTriGaucheADroite() = runTest {
        checkAll(
            Arb.float(0f, 0.7f, includeNaNs = false),
            Arb.float(0f, 0.7f, includeNaNs = false),
            Arb.float(0.1f, 0.9f, includeNaNs = false),
        ) { x1, x2, conf ->
            val u = listOf(DetectedFace(FaceBox(x1, 0.1f, 0.2f, 0.2f), confidence = conf))
            val f = listOf(DetectedFace(FaceBox(x2, 0.5f, 0.2f, 0.2f), confidence = conf))
            val merged = WhoLogic.mergeUprightAndFlipped(u, f)
            assertTrue(merged.zipWithNext().all { (a, b) -> a.box.x <= b.box.x })
        }
    }

    @Test
    fun mapperWhoAiContratEtPropriete() = runTest {
        val req = WhoAiRequest(
            image = "data:image/jpeg;base64,/9j/4AAQ",
            tmdbId = "603",
            type = MediaType.Movie,
            time = 123.5,
            language = "fr-FR",
            title = "Matrix",
            cast = listOf(WhoCastLine(6384, "Keanu Reeves", "Neo")),
            local = listOf(WhoLocalFace(0.2f, 0.1f, 0.3f, 0.4f, "", 78)),
            face = FaceBox(0.2f, 0.1f, 0.3f, 0.4f),
            animated = false,
        )
        val encoded = WhoAiMapper.encodeRequest(req)
        assertEquals("movie", encoded["type"]?.jsonPrimitive?.content)
        assertEquals("603", encoded["tmdbId"]?.jsonPrimitive?.content)
        assertEquals(1, encoded["cast"]?.jsonArray?.size)
        assertEquals(1, encoded["local"]?.jsonArray?.size)
        assertNotNull(encoded["face"]?.jsonObject)

        val raw = Json.parseToJsonElement(
            """
            {
              "ok": true,
              "intro": "C'est bien Keanu Reeves.",
              "actor": {"id": 6384, "name": "Keanu Reeves", "note": "Acteur canadien", "profilePath": "/k.jpg", "birthday": "1964-09-02", "deathday": null, "age": 61},
              "character": {"name": "Neo", "note": "L'Élu"},
              "otherRole": {"title": "John Wick", "year": 2014},
              "trivia": ["Il a donné une grande partie de son cachet à l'équipe."],
              "model": "google/gemini-4-hydrogen"
            }
            """.trimIndent(),
        )
        val ans = WhoAiMapper.parseAnswer(raw)
        assertNotNull(ans)
        assertTrue(ans.ok)
        assertEquals("Keanu Reeves", ans.actor?.name)
        assertEquals("Acteur canadien", ans.actor?.note)
        assertEquals("/k.jpg", ans.actor?.profilePath)
        assertEquals("1964-09-02", ans.actor?.birthday)
        assertNull(ans.actor?.deathday)
        assertEquals(61, ans.actor?.age)
        assertEquals(6384, ans.actor?.id)
        assertEquals("Neo", ans.character?.name)
        assertEquals("L'Élu", ans.character?.note)
        assertEquals("C'est bien Keanu Reeves.", ans.intro)
        assertEquals("google/gemini-4-hydrogen", ans.model)
        assertEquals("John Wick", ans.otherRole?.title)
        assertEquals(2014, ans.otherRole?.year)
        assertEquals(1, ans.trivia.size)
        assertNull(WhoAiMapper.parseAnswer(JsonPrimitive("invalid")))
        assertNull(WhoAiMapper.parseAnswer(Json.parseToJsonElement("""{"intro":"sans ok"}""")))

        // Champs optionnels / vides et animated = true :
        val animatedEnc = WhoAiMapper.encodeRequest(req.copy(face = null, animated = true))
        assertNull(animatedEnc["face"])
        assertEquals("true", animatedEnc["animated"]?.jsonPrimitive?.content)
        assertNull(encoded["animated"])

        val blankFields = WhoAiMapper.parseAnswer(
            Json.parseToJsonElement(
                """
                {
                  "ok": false,
                  "actor": {"name": "Jean Gabin", "profilePath": "   ", "birthday": "", "deathday": "1976-11-15"},
                  "character": {},
                  "otherRole": {"title": "  "},
                  "trivia": ["", "   ", "Tourné en 1960"]
                }
                """.trimIndent(),
            ),
        )
        assertNotNull(blankFields)
        assertEquals("", blankFields.intro)
        assertEquals("", blankFields.model)
        assertEquals("Jean Gabin", blankFields.actor?.name)
        assertEquals("", blankFields.actor?.note)
        assertNull(blankFields.actor?.profilePath)
        assertNull(blankFields.actor?.birthday)
        assertEquals("1976-11-15", blankFields.actor?.deathday)
        assertNull(blankFields.actor?.age)
        assertEquals("", blankFields.character?.name)
        assertEquals("", blankFields.character?.note)
        assertNull(blankFields.otherRole)
        assertEquals(listOf("Tourné en 1960"), blankFields.trivia)

        val emptyActor = WhoAiMapper.parseAnswer(Json.parseToJsonElement("""{"ok":true,"actor":{"name":"  "}}"""))
        assertNull(emptyActor?.actor)

        checkAll(Arb.int(1, 999_999), Arb.string(1, 20)) { id, title ->
            val obj = WhoAiMapper.encodeRequest(req.copy(tmdbId = id.toString(), title = title, type = MediaType.Series, season = 1, episode = 2))
            assertEquals("tv", obj["type"]?.jsonPrimitive?.content)
            assertEquals(id.toString(), obj["tmdbId"]?.jsonPrimitive?.content)
        }
    }
}
