package app.laststream.ui.screens.player

import app.laststream.core.model.GenreRule
import app.laststream.core.model.LangRuleAction
import app.laststream.core.model.LangRulesEngine
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleFacts
import app.laststream.core.model.TitleLangContext
import app.laststream.ui.screens.settings.AppPreferences
import app.laststream.ui.screens.settings.PrefsMapping
import app.laststream.ui.screens.settings.ProfileOptions

/** Ce qu'il faut savoir du titre et du profil pour appliquer les règles de langue. */
internal data class LangFacts(val type: MediaType, val facts: TitleFacts? = null, val kid: Boolean = false, val remembered: String? = null)

/**
 * Langues effectives d'un titre (`resolveTitleLangPrefs` de data/langResolve.ts), du plus fort au plus faible : « Toujours
 * dans ma langue », choix mémorisé pour ce titre, règles conditionnelles, règle du genre, réglages généraux.
 */
internal object TitleLanguages {
    private val DUB = GenreRule(true, AppPreferences.SAME, AppPreferences.SAME, ifForeign = true)
    private val VOST = GenreRule(true, AppPreferences.ORIGINAL, AppPreferences.SAME, ifForeign = true)
    private val VO = GenreRule(true, AppPreferences.ORIGINAL, AppPreferences.NONE, ifForeign = true)

    fun of(prefs: AppPreferences, title: LangFacts): LangPrefs {
        val o = prefs.options
        if (dubOnly(o, title.kid)) return apply(prefs, DUB, title.facts)
        val (audio, subtitle) = LangPolicy.recall(title.remembered)
        val rule = conditional(o, title)
        val base = when {
            rule == LangRuleAction.Same -> general(prefs, title.facts)
            rule != null -> apply(prefs, rule.asRule(), title.facts)
            else -> genreRule(o, title)?.let { apply(prefs, it, title.facts) } ?: general(prefs, title.facts)
        }
        return base.copy(rememberedAudio = audio, rememberedSubtitle = subtitle, steersSource = base.steersSource || audio != null)
    }

    /** Vide : réglage du profil jamais touché, activé d'office pour un enfant. */
    private fun dubOnly(o: ProfileOptions, kid: Boolean): Boolean = o.dubOnly.value.ifEmpty { if (kid) "1" else "0" } == "1"

    private fun conditional(o: ProfileOptions, t: LangFacts): LangRuleAction? {
        val f = t.facts ?: TitleFacts()
        val ctx = TitleLangContext(
            isAnime = f.isAnime,
            isMovie = t.type == MediaType.Movie,
            isCartoon = f.isCartoon,
            isDocumentary = f.isDocumentary,
            originCountry = f.originCountries.firstOrNull(),
            originalLanguage = f.originalLanguage,
        )
        return LangRulesEngine.decode(o.customLangRules.value).firstOrNull { LangRulesEngine.matches(it, ctx) }?.action
    }

    private fun LangRuleAction.asRule(): GenreRule = when (this) {
        LangRuleAction.Vostfr -> VOST
        LangRuleAction.Vo -> VO
        LangRuleAction.Dub, LangRuleAction.Same -> DUB
    }

    /** Première règle active du plus précis au plus large : anime, dessin animé, documentaire, série (`langKindsOf`). */
    private fun genreRule(o: ProfileOptions, t: LangFacts): GenreRule? {
        val f = t.facts ?: TitleFacts()
        return listOfNotNull(
            o.ruleAnime.takeIf { f.isAnime },
            o.ruleCartoon.takeIf { f.isCartoon },
            o.ruleDocs.takeIf { f.isDocumentary },
            o.ruleSeries.takeIf { t.type == MediaType.Series },
        ).map { PrefsMapping.decodeRule(it.value) }.firstOrNull { it.on }
    }

    private fun apply(prefs: AppPreferences, rule: GenreRule, facts: TitleFacts?): LangPrefs {
        val mine = PrefsMapping.mineOf(prefs.audioLang)
        val audio = if (rule.audio == AppPreferences.SAME) mine else spoken(rule.audio, facts)
        return LangPrefs(
            audio = listOfNotNull(audio, spoken(prefs.audioLang, facts), mine).distinct(),
            subtitle = when (rule.subs) {
                AppPreferences.NONE, FORCED -> null
                AppPreferences.SAME -> mine
                else -> rule.subs
            },
            subtitleAlways = !rule.ifForeign,
            noSubtitles = rule.subs == AppPreferences.NONE,
            steersSource = true,
        )
    }

    private fun general(prefs: AppPreferences, facts: TitleFacts?): LangPrefs {
        val main = spoken(prefs.audioLang, facts)
        val second = prefs.audioLang2.takeIf { it != AppPreferences.NONE }?.let { spoken(it, facts) }
        val audio = listOfNotNull(main, second).distinct()
        val learnt = prefs.options.learnLang.value.takeIf { prefs.options.learn.on && it != main }
        if (learnt == null) return LangPrefs(audio, prefs.subtitleLanguages().firstOrNull()?.let { if (it == AppPreferences.ORIGINAL) PrefsMapping.mineOf(it) else it })
        return LangPrefs((listOf(learnt) + audio).distinct(), PrefsMapping.mineOf(prefs.audioLang), learning = learnt, steersSource = true)
    }

    /** Code de langue parlé : la version originale devient la langue d'origine du titre, null si on ne la connaît pas. */
    private fun spoken(code: String, facts: TitleFacts?): String? = if (code == AppPreferences.ORIGINAL) facts?.originalLanguage else code

    private const val FORCED = "forced"
}
