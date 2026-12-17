package app.laststream.core.model

/** Type de contenu ciblé par une règle conditionnelle de langue. */
enum class LangRuleTarget { Anime, Movie, Series, Cartoon, Documentary, Any }

/** Origine / région ciblée par une règle conditionnelle de langue. */
enum class LangRuleOrigin { Any, Japan, Usa, France, Korea, Europe }

/** Action de langue appliquée lorsque la règle correspond. */
enum class LangRuleAction { Dub, Vostfr, Vo, Same }

/** Règle conditionnelle ordonnée (ex. Anime / Japon → VOSTFR, Films → VF, Séries US → VOSTFR). */
data class ConditionalLangRule(
    val id: String,
    val target: LangRuleTarget,
    val origin: LangRuleOrigin,
    val action: LangRuleAction,
    val enabled: Boolean = true,
)

/** Métadonnées d'un titre utilisées pour évaluer les règles conditionnelles. */
data class TitleLangContext(
    val isAnime: Boolean = false,
    val isMovie: Boolean = false,
    val isCartoon: Boolean = false,
    val isDocumentary: Boolean = false,
    val originCountry: String? = null,
    val originalLanguage: String? = null,
)

/**
 * Moteur pur de règles conditionnelles de langue (réf. `data/langRules.ts` et `settings-langrules.ts`) :
 * ajout, suppression, activation, réordonnancement, sérialisation stable et résolution prioritaire.
 */
object LangRulesEngine {
    private val EUROPE_COUNTRIES = setOf("FR", "DE", "ES", "IT", "GB", "UK", "BE", "CH", "NL", "SE", "NO", "DK", "PL", "PT")
    private val EUROPE_LANGS = setOf("fr", "de", "es", "it", "nl", "sv", "no", "da", "pl", "pt")

    /** Règles recommandées par défaut (Anime/JP → VOSTFR, Films → VF, Séries US → VOSTFR). */
    fun defaultRules(): List<ConditionalLangRule> = listOf(
        ConditionalLangRule("r1", LangRuleTarget.Anime, LangRuleOrigin.Japan, LangRuleAction.Vostfr),
        ConditionalLangRule("r2", LangRuleTarget.Movie, LangRuleOrigin.Any, LangRuleAction.Dub),
        ConditionalLangRule("r3", LangRuleTarget.Series, LangRuleOrigin.Usa, LangRuleAction.Vostfr),
    )

    /** Ajoute une règle en fin de liste avec un identifiant déterministe unique. */
    fun addRule(
        rules: List<ConditionalLangRule>,
        target: LangRuleTarget,
        origin: LangRuleOrigin,
        action: LangRuleAction,
    ): List<ConditionalLangRule> {
        val nextNum = rules.mapNotNull { it.id.removePrefix("r").toIntOrNull() }.maxOrNull()?.plus(1) ?: 1
        return rules + ConditionalLangRule("r$nextNum", target, origin, action, enabled = true)
    }

    /** Supprime la règle portant [id]. */
    fun removeRule(rules: List<ConditionalLangRule>, id: String): List<ConditionalLangRule> =
        rules.filterNot { it.id == id }

    /** Active ou désactive la règle portant [id]. */
    fun toggleRule(rules: List<ConditionalLangRule>, id: String, enabled: Boolean): List<ConditionalLangRule> =
        rules.map { if (it.id == id) it.copy(enabled = enabled) else it }

    /** Monte la règle [id] d'un cran dans l'ordre de priorité. */
    fun moveUp(rules: List<ConditionalLangRule>, id: String): List<ConditionalLangRule> {
        val idx = rules.indexOfFirst { it.id == id }
        if (idx <= 0) return rules
        val out = rules.toMutableList()
        val item = out.removeAt(idx)
        out.add(idx - 1, item)
        return out
    }

    /** Descend la règle [id] d'un cran dans l'ordre de priorité. */
    fun moveDown(rules: List<ConditionalLangRule>, id: String): List<ConditionalLangRule> {
        val idx = rules.indexOfFirst { it.id == id }
        if (idx < 0 || idx >= rules.lastIndex) return rules
        val out = rules.toMutableList()
        val item = out.removeAt(idx)
        out.add(idx + 1, item)
        return out
    }

    /** Vrai si [rule] s'applique au titre décrit par [ctx]. */
    fun matches(rule: ConditionalLangRule, ctx: TitleLangContext): Boolean {
        if (!rule.enabled) return false
        return matchesTarget(rule.target, ctx) && matchesOrigin(rule.origin, ctx)
    }

    /** Résout l'action de langue pour [ctx] : `dubOnly` prime, sinon la première règle active qui correspond. */
    fun resolve(rules: List<ConditionalLangRule>, ctx: TitleLangContext, dubOnly: Boolean): LangRuleAction {
        if (dubOnly) return LangRuleAction.Dub
        return rules.firstOrNull { matches(it, ctx) }?.action ?: LangRuleAction.Same
    }

    /** Sérialise la liste de règles en chaîne compacte stockable dans les préférences. */
    fun encode(rules: List<ConditionalLangRule>): String =
        rules.joinToString(";") { r ->
            listOf(r.id, r.target.name, r.origin.name, r.action.name, if (r.enabled) "1" else "0").joinToString("|")
        }

    /** Désérialise une chaîne produite par [encode] (entrées invalides ignorées). */
    fun decode(raw: String): List<ConditionalLangRule> {
        if (raw.isBlank()) return emptyList()
        return raw.split(';').mapNotNull { entry ->
            val p = entry.split('|')
            if (p.size != 5 || p[0].isBlank()) return@mapNotNull null
            val target = LangRuleTarget.entries.firstOrNull { it.name == p[1] } ?: return@mapNotNull null
            val origin = LangRuleOrigin.entries.firstOrNull { it.name == p[2] } ?: return@mapNotNull null
            val action = LangRuleAction.entries.firstOrNull { it.name == p[3] } ?: return@mapNotNull null
            ConditionalLangRule(p[0], target, origin, action, p[4] == "1")
        }
    }

    private fun matchesTarget(target: LangRuleTarget, ctx: TitleLangContext): Boolean = when (target) {
        LangRuleTarget.Any -> true
        LangRuleTarget.Anime -> ctx.isAnime
        LangRuleTarget.Movie -> ctx.isMovie
        LangRuleTarget.Cartoon -> ctx.isCartoon && !ctx.isAnime
        LangRuleTarget.Documentary -> ctx.isDocumentary
        LangRuleTarget.Series -> !ctx.isMovie && !ctx.isAnime && !ctx.isCartoon
    }

    private fun matchesOrigin(origin: LangRuleOrigin, ctx: TitleLangContext): Boolean {
        val country = ctx.originCountry?.trim()?.uppercase().orEmpty()
        val lang = ctx.originalLanguage?.trim()?.lowercase().orEmpty()
        return when (origin) {
            LangRuleOrigin.Any -> true
            LangRuleOrigin.Japan -> country == "JP" || lang == "ja"
            LangRuleOrigin.Usa -> country == "US" || country == "GB" || lang == "en"
            LangRuleOrigin.France -> country == "FR" || lang == "fr"
            LangRuleOrigin.Korea -> country == "KR" || lang == "ko"
            LangRuleOrigin.Europe -> country in EUROPE_COUNTRIES || lang in EUROPE_LANGS
        }
    }
}
