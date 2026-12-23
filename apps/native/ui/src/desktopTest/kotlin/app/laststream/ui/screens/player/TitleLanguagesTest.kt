package app.laststream.ui.screens.player

import app.laststream.core.model.ConditionalLangRule
import app.laststream.core.model.GenreRule
import app.laststream.core.model.LangRuleAction
import app.laststream.core.model.LangRuleOrigin
import app.laststream.core.model.LangRuleTarget
import app.laststream.core.model.LangRulesEngine
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleFacts
import app.laststream.core.settings.InMemorySettings
import app.laststream.ui.screens.settings.AppPreferences
import app.laststream.ui.screens.settings.PrefsMapping
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Langues d'un titre : enfant, choix mémorisé, règles conditionnelles, règle du genre, réglages généraux. */
class TitleLanguagesTest {
    private val prefs = AppPreferences(InMemorySettings())
    private val anime = LangFacts(MediaType.Series, TitleFacts(listOf(TitleFacts.ANIMATION), "ja", listOf("JP")))
    private val film = LangFacts(MediaType.Movie, TitleFacts(originalLanguage = "en", originCountries = listOf("US")))

    private fun rule(target: LangRuleTarget, action: LangRuleAction) =
        prefs.options.customLangRules.set(LangRulesEngine.encode(listOf(ConditionalLangRule("r", target, LangRuleOrigin.Any, action))))

    @Test
    fun unEnfantEntendToujoursSaLangue() {
        rule(LangRuleTarget.Any, LangRuleAction.Vo)
        assertEquals("fr", TitleLanguages.of(prefs, anime.copy(kid = true)).audio.first())
        prefs.options.dubOnly.set("0")
        assertEquals("ja", TitleLanguages.of(prefs, anime.copy(kid = true)).audio.first())
    }

    @Test
    fun regleConditionnelleAvantLeGenre() {
        prefs.options.ruleAnime.set(PrefsMapping.encodeRule(GenreRule(true, "fr", AppPreferences.NONE, ifForeign = true)))
        assertEquals("fr", TitleLanguages.of(prefs, anime).audio.first())
        rule(LangRuleTarget.Anime, LangRuleAction.Vostfr)
        val vost = TitleLanguages.of(prefs, anime)
        assertEquals("ja" to "fr", vost.audio.first() to vost.subtitle)
        assertTrue(vost.steersSource)
        rule(LangRuleTarget.Anime, LangRuleAction.Same)
        assertFalse(TitleLanguages.of(prefs, anime).steersSource)
        rule(LangRuleTarget.Anime, LangRuleAction.Dub)
        assertEquals("fr", TitleLanguages.of(prefs, anime).audio.first())
    }

    @Test
    fun versionOriginaleSeuleSansSousTitre() {
        rule(LangRuleTarget.Movie, LangRuleAction.Vo)
        val vo = TitleLanguages.of(prefs, film)
        assertEquals("en", vo.audio.first())
        assertNull(vo.subtitle)
        assertTrue(vo.noSubtitles)
    }

    @Test
    fun sousTitresDUneAutreLangueSelonLaRegleDuGenre() {
        prefs.options.ruleSeries.set(PrefsMapping.encodeRule(GenreRule(true, AppPreferences.ORIGINAL, "en", ifForeign = false)))
        val s = TitleLanguages.of(prefs, LangFacts(MediaType.Series, TitleFacts(originalLanguage = "ko")))
        assertEquals("ko" to "en", s.audio.first() to s.subtitle)
        assertTrue(s.subtitleAlways)
    }

    @Test
    fun apprentissageEtChoixMemorise() {
        prefs.options.learn.set("1")
        prefs.options.learnLang.set("en")
        val learning = TitleLanguages.of(prefs, film)
        assertEquals(listOf("en", "fr"), learning.audio.take(2))
        assertEquals("en" to "fr", learning.learning to learning.subtitle)
        val kept = TitleLanguages.of(prefs, film.copy(remembered = "es|fr"))
        assertEquals("es" to "fr", kept.rememberedAudio to kept.rememberedSubtitle)
    }
}
