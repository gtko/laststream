package app.laststream.core.props

import app.laststream.core.data.PrefsJson
import app.laststream.core.data.RealAccountRepository
import app.laststream.core.model.GenreRule
import app.laststream.core.model.LangPrefs
import app.laststream.core.model.ProfileDraft
import app.laststream.core.model.ProfilePrefs
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.arbitrary.Codepoint
import io.kotest.property.arbitrary.alphanumeric
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — réglages du profil : JSON du compte ↔ modèle sans perte, corps des profils sans champ inventé. */
class PrefsPropertyTest {
    private val code = Arb.element("fr", "en", "ja", "vo", "main", "none", "forced")
    private val rule = arbitrary { GenreRule(Arb.boolean().bind(), code.bind(), code.bind(), Arb.boolean().bind()) }
    private val lang = arbitrary {
        LangPrefs(code.bind(), code.bind(), Arb.boolean().bind(), code.bind(), Arb.boolean().bind(), code.bind(), rule.bind(), rule.bind(), rule.bind(), rule.bind())
    }
    private val word = Arb.string(1..10, Codepoint.alphanumeric()).orNull(0.3)
    private val flag = Arb.boolean().orNull(0.3)
    private val prefs = arbitrary {
        val theme = word.bind()
        ProfilePrefs(
            themeId = theme, accent = theme?.let { word.bind() }, palette = word.bind(), region = word.bind(), autoplay = flag.bind(),
            bandwidth = Arb.element("auto", "2", "50", "100").orNull(0.3).bind(), skipIntro = flag.bind(), skipRecap = flag.bind(),
            skipNext = flag.bind(), skipFiller = flag.bind(), lateNight = flag.bind(), hideSpoilers = flag.bind(), sensitive = word.bind(),
            trailerAutoplay = flag.bind(), langPrefs = lang.orNull(0.3).bind(), langDubOnly = flag.bind(),
            homeGenres = Arb.list(Arb.element("27", "16", "anime", "telenovela"), 0..4).orNull(0.3).bind(),
            customPalettes = Arb.element("[]", PALETTES).orNull(0.3).bind(),
        )
    }

    @Test
    fun encodePuisDecodeRendLesMemesReglages() = runTest {
        checkAll(PROPS, prefs) { p ->
            assertEquals(p, PrefsJson.decode(PrefsJson.encode(p)))
        }
    }

    @Test
    fun seulsLesReglagesRenseignesPartent() = runTest {
        checkAll(PROPS, prefs) { p ->
            val keys = PrefsJson.encode(p).keys
            assertEquals(p.region != null, "region" in keys)
            assertEquals(p.langPrefs != null, "langPrefs" in keys)
            assertEquals(p.homeGenres != null, "homeGenres" in keys)
            assertEquals(p.customPalettes != null, "customPalettes" in keys)
        }
    }

    @Test
    fun leCorpsDuProfilNeContientQueLesChampsDemandes() = runTest {
        val draft = arbitrary {
            ProfileDraft(
                name = word.bind(), color = Arb.element("#ff5a36", "#19c3a6").orNull(0.5).bind(), avatar = word.bind(),
                clearAvatar = Arb.boolean().bind(), kid = flag.bind(), kidMaxAge = Arb.element(10, 12, 16, 18).orNull(0.5).bind(),
                pin = Arb.int(1000..9999).orNull(0.5).bind()?.toString(), clearPin = Arb.boolean().bind(),
            )
        }
        checkAll(PROPS, draft) { d ->
            val b = RealAccountRepository.profileBody(d)
            assertEquals(d.name != null, "name" in b)
            assertEquals(d.kid != null, "isKid" in b)
            if (d.clearPin) assertEquals(JsonNull, b["pin"]) else assertEquals(d.pin?.let(::JsonPrimitive), b["pin"])
            if (d.clearAvatar) assertEquals(JsonNull, b["avatar"])
            assertTrue(b.keys.all { it in setOf("name", "avatarColor", "avatar", "isKid", "kidMaxAge", "pin") })
        }
    }

    private companion object {
        const val PALETTES = """[{"name":"Mer","colors":{"bg":"#001122","surface":"#112233","text":"#eeeeee","accent":"#33ccff"}}]"""
    }
}
