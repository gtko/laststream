package app.laststream.ui.screens.settings

import app.laststream.core.model.GenreRule
import app.laststream.core.model.LangPrefs
import app.laststream.core.model.ProfilePrefs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Correspondances pures des réglages : règles de langue par genre (data/langRules.ts du web), scènes sensibles
 * (sensitivePrefs.ts), genres exclus, qualité, et l'instantané envoyé au compte (`snapshotPrefs`) ou reçu (`applyPrefs`).
 */
object PrefsMapping {
    val DEFAULT_LANG = LangPrefs()

    /** Préréglages d'accent du web (data/theme.ts `PRESETS`) et leur couleur. */
    val ACCENT_PRESETS = mapOf("laststream" to 0xFFFF5A36, "stremio" to 0xFF7B5BF5, "teal" to 0xFF19C3A6, "amber" to 0xFFF5B700)
    const val CUSTOM = "custom"

    // ---------- règles de langue ----------

    fun encodeRule(r: GenreRule): String = listOf(if (r.on) "1" else "0", r.audio, r.subs, if (r.ifForeign) "1" else "0").joinToString("|")

    fun decodeRule(s: String, fallback: GenreRule = GenreRule()): GenreRule {
        val p = s.split('|')
        if (p.size != 4) return fallback
        return GenreRule(p[0] == "1", p[1], p[2], p[3] == "1")
    }

    /** Ma langue : la langue audio principale (`fr` quand elle vaut « version originale »). */
    fun mineOf(audio: String): String = if (audio == "vo") "fr" else audio

    /** Choix simple d'une règle (`same`, `dub`, `vost`, `vo`), `custom` pour un ancien réglage détaillé. */
    fun presetOf(g: GenreRule, audio: String): String {
        if (!g.on) return "same"
        val mine = mineOf(audio)
        val audioMine = g.audio == "main" || g.audio == mine
        val subsMine = g.subs == "main" || g.subs == mine
        val audioVo = g.audio == "vo" || (g.audio == "ja" && mine != "ja")
        return when {
            audioMine && (g.subs == "forced" || g.subs == "none" || (subsMine && g.ifForeign)) -> "dub"
            audioVo && subsMine && g.ifForeign -> "vost"
            audioVo && g.subs == "none" -> "vo"
            else -> "custom"
        }
    }

    fun ruleOf(preset: String, base: GenreRule): GenreRule = when (preset) {
        "dub" -> GenreRule(true, "main", "main", true)
        "vost" -> GenreRule(true, "vo", "main", true)
        "vo" -> GenreRule(true, "vo", "none", true)
        "custom" -> base
        else -> base.copy(on = false)
    }

    // ---------- scènes sensibles ----------

    val SENSITIVE_CATEGORIES = listOf("nudity", "suggestive", "blood", "monster")

    /** Catégories choisies et mode (`blur` ou `hide`) d'un JSON enregistré ; illisible : rien, flouter. */
    fun sensitiveOf(raw: String): Pair<Set<String>, String> {
        val o = runCatching { Json.parseToJsonElement(raw) as? JsonObject }.getOrNull() ?: return emptySet<String>() to "blur"
        val cats = (o["categories"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content }.orEmpty()
        val mode = if ((o["mode"] as? JsonPrimitive)?.content == "hide") "hide" else "blur"
        return SENSITIVE_CATEGORIES.filter { it in cats }.toSet() to mode
    }

    fun sensitiveJson(categories: Set<String>, mode: String): String = buildJsonObject {
        put("categories", JsonArray(SENSITIVE_CATEGORIES.filter { it in categories }.map(::JsonPrimitive)))
        put("mode", if (mode == "hide") "hide" else "blur")
    }.toString()

    // ---------- genres exclus ----------

    fun genresOf(raw: String): List<String> = raw.split(',').map { it.trim() }.filter { it.isNotEmpty() }.distinct()

    /** Ajoute ou retire les identifiants d'un genre (un genre peut en regrouper plusieurs, film et série). */
    fun toggleGenres(raw: String, ids: List<String>, banned: Boolean): String {
        val cur = genresOf(raw)
        val next = if (banned) (cur + ids).distinct() else cur.filter { it !in ids }
        return next.joinToString(",")
    }

    // ---------- qualité ----------

    private val QUALITY = listOf("eco" to "720p", "balanced" to "auto", "best" to "2160p")
    fun qualityOf(cap: String): String = QUALITY.firstOrNull { it.second == cap }?.first.orEmpty()
    fun capOf(preset: String): String? = QUALITY.firstOrNull { it.first == preset }?.second

    // ---------- couleurs ----------

    fun hexOf(argb: Long): String = "#" + (argb and 0xFFFFFF).toString(16).padStart(6, '0').uppercase()

    fun argbOf(hex: String?): Long? {
        val h = hex?.trim()?.removePrefix("#")?.takeIf { it.length == 6 } ?: return null
        return h.toLongOrNull(16)?.let { 0xFF000000 or it }
    }

    // ---------- instantané du compte ----------

    private fun flag(p: Pref): Boolean? = p.value.takeIf { it.isNotEmpty() }?.let { it == "1" }

    /** Réglages du profil à envoyer au compte (mêmes clés que le web). */
    fun snapshot(p: AppPreferences): ProfilePrefs {
        val o = p.options
        val theme = o.themeId.value
        return ProfilePrefs(
            themeId = theme,
            accent = p.accent?.let(::hexOf) ?: ACCENT_PRESETS[theme]?.let(::hexOf),
            palette = p.paletteId,
            region = o.region.value,
            autoplay = p.playMode == AppPreferences.PlayMode.Start,
            bandwidth = o.bandwidth.value,
            skipIntro = o.skipIntro.on,
            skipRecap = o.skipRecap.on,
            skipNext = p.autoNext,
            skipFiller = o.skipFiller.on,
            lateNight = o.lateNight.on,
            hideSpoilers = o.hideSpoilers.on,
            sensitive = o.sensitive.value.ifEmpty { null },
            trailerAutoplay = flag(o.trailerAutoplay),
            langPrefs = langOf(p),
            langDubOnly = flag(o.dubOnly),
            homeGenres = genresOf(o.homeGenres.value),
            customPalettes = CustomPalettes.write(p.customPalettes),
        )
    }

    private fun langOf(p: AppPreferences): LangPrefs {
        val o = p.options
        val d = DEFAULT_LANG
        return LangPrefs(
            p.audioLang, p.audioLang2, p.subtitlesOn, p.subtitleLang, o.learn.on, o.learnLang.value,
            decodeRule(o.ruleAnime.value, d.anime), decodeRule(o.ruleCartoon.value, d.cartoon), decodeRule(o.ruleDocs.value, d.docs), decodeRule(o.ruleSeries.value, d.series),
        )
    }

    /**
     * Applique les réglages du compte (`applyPrefs` du web) sans les renvoyer. Absents : la valeur par défaut, jamais le
     * choix d'un autre profil (ambiance, spoilers, scènes sensibles, bande-annonce, « toujours dans ma langue »).
     */
    fun apply(r: ProfilePrefs, p: AppPreferences) = p.silently {
        val o = p.options
        r.themeId?.let { o.themeId.receive(it) }
        if (r.themeId != null || r.accent != null) p.updateAccent(if (r.themeId == "laststream") null else argbOf(r.accent))
        r.customPalettes?.let { p.receiveCustomPalettes(CustomPalettes.read(it)) }
        p.updatePalette(r.palette ?: app.laststream.ui.design.LsPalettes.DEFAULT_ID)
        r.region?.let { o.region.receive(it) }
        r.autoplay?.let { p.updatePlayMode(if (it) AppPreferences.PlayMode.Start else AppPreferences.PlayMode.Choose) }
        r.bandwidth?.let { o.bandwidth.receive(it) }
        r.skipNext?.let { p.updateAutoNext(it) }
        receiveFlags(r, o)
        o.sensitive.receive(r.sensitive)
        o.homeGenres.receive(r.homeGenres?.joinToString(","))
        r.langPrefs?.let { applyLang(it, p) }
        o.dubOnly.receive(r.langDubOnly?.let { if (it) "1" else "0" })
    }

    private fun receiveFlags(r: ProfilePrefs, o: ProfileOptions) {
        val b = { v: Boolean? -> v?.let { if (it) "1" else "0" } }
        b(r.skipIntro)?.let(o.skipIntro::receive)
        b(r.skipRecap)?.let(o.skipRecap::receive)
        b(r.skipFiller)?.let(o.skipFiller::receive)
        b(r.lateNight)?.let(o.lateNight::receive)
        o.hideSpoilers.receive(b(r.hideSpoilers))
        o.trailerAutoplay.receive(b(r.trailerAutoplay))
    }

    private fun applyLang(l: LangPrefs, p: AppPreferences) {
        val o = p.options
        p.updateAudioLang(l.audio)
        p.updateAudioLang2(l.audio2)
        p.updateSubtitlesOn(l.subsOn)
        p.updateSubtitleLang(l.subs)
        o.learn.receive(if (l.learn) "1" else "0")
        o.learnLang.receive(l.learnLang)
        o.ruleAnime.receive(encodeRule(l.anime))
        o.ruleCartoon.receive(encodeRule(l.cartoon))
        o.ruleDocs.receive(encodeRule(l.docs))
        o.ruleSeries.receive(encodeRule(l.series))
    }
}
