package app.laststream.ui.screens.player

import app.laststream.player.Track
import app.laststream.player.TrackKind

/** Préférences de langue d'une lecture (réglages du profil et choix mémorisé pour ce titre). */
data class LangPrefs(
    /** Langues audio voulues, dans l'ordre (codes ISO ; la « version originale » déjà résolue). */
    val audio: List<String>,
    /** Langue des sous-titres complets ; null : sous-titres désactivés. */
    val subtitle: String?,
    /** Langue audio mémorisée pour ce titre (choix manuel antérieur), prioritaire si la piste existe. */
    val rememberedAudio: String? = null,
    /** Sous-titres mémorisés pour ce titre : code de langue, ou [OFF]. */
    val rememberedSubtitle: String? = null,
    /** Sous-titres même quand l'audio est déjà dans leur langue (règle de genre « toujours »). */
    val subtitleAlways: Boolean = false,
    /** Aucun sous-titre, pas même une piste « forcée » (règle « version originale seule »). */
    val noSubtitles: Boolean = false,
    /** Mode apprentissage : langue apprise, affichée en second sous-titre quand l'audio est dans cette langue. */
    val learning: String? = null,
    /** Une règle (« toujours dans ma langue », genre, choix mémorisé) impose l'audio : elle oriente aussi la source. */
    val steersSource: Boolean = false,
) {
    companion object { const val OFF = "off" }
}

/** Pistes choisies : audio (null : laisser le moteur) et sous-titres (null : aucun). */
data class TrackPick(val audioId: Int?, val subtitleId: Int?, val secondSubtitleId: Int? = null)

/**
 * Règles de langue des pistes (apps/web/src/player/langPolicy.ts), communes aux deux moteurs :
 * - audio : choix mémorisé pour ce titre, sinon première langue voulue présente, en évitant commentaire et audiodescription ;
 * - sous-titres : complets dans la langue voulue quand l'audio n'y est pas (en évitant les « forcés » et les SDH si une
 *   piste normale existe) ; sinon seulement une piste « forcée » dans la langue de l'audio (panneaux, dialogues étrangers) ;
 * - langue d'une piste : balise, sinon indice du titre (VFF, VOSTFR, « English »…).
 * Fonctions pures, testées.
 */
object LangPolicy {
    private val aliases = mapOf(
        "fre" to "fr", "fra" to "fr", "eng" to "en", "spa" to "es", "ger" to "de", "deu" to "de", "ita" to "it",
        "por" to "pt", "jpn" to "ja", "kor" to "ko", "chi" to "zh", "zho" to "zh", "rus" to "ru", "dut" to "nl", "nld" to "nl",
        "ara" to "ar", "pol" to "pl", "swe" to "sv", "tur" to "tr",
    )
    private val titleHints = listOf(
        Regex("""\b(vff|vfq|vf|vfi|truefrench|french|francais|vostfr)\b""") to "fr",
        Regex("""\b(english|anglais)\b""") to "en",
        Regex("""\b(spanish|espanol|castellano|latino)\b""") to "es",
        Regex("""\b(german|deutsch|allemand)\b""") to "de",
        Regex("""\b(italian|italiano|italien)\b""") to "it",
        Regex("""\b(japanese|japonais)\b""") to "ja",
    )

    /** Code ISO 639-1 d'une balise (`fre`, `fr-CA` → `fr`), vide si inconnue ou `und`. */
    fun normalize(code: String?): String {
        val c = code?.lowercase()?.substringBefore('-')?.substringBefore('_')?.trim().orEmpty()
        if (c.isEmpty() || c == "und" || c == "mis" || c == "zxx") return ""
        return aliases[c] ?: c
    }

    /** Langue d'une piste : balise, sinon indice du titre ; vide si inconnue. */
    fun trackLang(t: Track): String = normalize(t.language).ifEmpty {
        val title = TextNorm.fold(t.title.orEmpty())
        titleHints.firstOrNull { it.first.containsMatchIn(title) }?.second.orEmpty()
    }

    private fun folded(t: Track) = TextNorm.fold(t.title.orEmpty())
    fun isCommentary(t: Track) = Regex("commentar|commentaire|director").containsMatchIn(folded(t))
    fun isDescriptive(t: Track) = Regex("""audio.?description|audiodescription|descriptive|\bad\b|malvoyant""").containsMatchIn(folded(t))
    fun isForced(t: Track) = t.forced || Regex("""\bforc""").containsMatchIn(folded(t))
    fun isSdh(t: Track) = Regex("""\b(sdh|cc|hearing|hoh|malentendant|sourds?)\b""").containsMatchIn(folded(t))

    private fun bestAudio(list: List<Track>): Track? = list.firstOrNull { !isCommentary(it) && !isDescriptive(it) } ?: list.firstOrNull()

    fun pickAudio(tracks: List<Track>, prefs: LangPrefs): Track? {
        val audio = tracks.filter { it.kind == TrackKind.Audio }
        for (lang in listOfNotNull(prefs.rememberedAudio) + prefs.audio) {
            val n = normalize(lang)
            if (n.isEmpty()) continue
            bestAudio(audio.filter { trackLang(it) == n })?.let { return it }
        }
        return audio.firstOrNull { it.default && !isCommentary(it) && !isDescriptive(it) } ?: bestAudio(audio)
    }

    fun pickSubtitle(tracks: List<Track>, prefs: LangPrefs, audioLang: String): Track? {
        val subs = tracks.filter { it.kind == TrackKind.Subtitle }
        val remembered = prefs.rememberedSubtitle
        if (remembered == LangPrefs.OFF || (remembered == null && prefs.noSubtitles)) return null
        val wanted = normalize(remembered ?: prefs.subtitle)
        if (wanted.isNotEmpty() && (wanted != audioLang || prefs.subtitleAlways)) fullSubtitle(subs, wanted)?.let { return it }
        // Audio déjà dans la langue voulue (ou rien de mieux) : seulement une piste forcée dans la langue de l'audio.
        return subs.firstOrNull { isForced(it) && audioLang.isNotEmpty() && trackLang(it) == audioLang }
    }

    /** Sous-titre complet dans [lang], sans annotations pour malentendants si une piste normale existe. */
    private fun fullSubtitle(subs: List<Track>, lang: String): Track? {
        val full = subs.filter { trackLang(it) == lang && !isForced(it) }
        return full.firstOrNull { !isSdh(it) } ?: full.firstOrNull()
    }

    fun pick(tracks: List<Track>, prefs: LangPrefs): TrackPick {
        val audio = pickAudio(tracks, prefs)
        val audioLang = audio?.let(::trackLang).orEmpty()
        val subtitle = pickSubtitle(tracks, prefs, audioLang)
        val learnt = prefs.learning?.let(::normalize)?.takeIf { it == audioLang && prefs.rememberedSubtitle == null }
            ?.let { fullSubtitle(tracks.filter { t -> t.kind == TrackKind.Subtitle }, it) }
        // Une seule des deux langues : elle prend la place du sous-titre principal.
        if (subtitle == null) return TrackPick(audio?.id, learnt?.id)
        return TrackPick(audio?.id, subtitle.id, learnt?.id?.takeIf { it != subtitle.id })
    }

    /** Valeur mémorisée d'un choix manuel : `audio|sous-titres` (langues ; `off` pour sans sous-titres). */
    fun remember(tracks: List<Track>): String {
        val a = tracks.firstOrNull { it.kind == TrackKind.Audio && it.selected }?.let(::trackLang).orEmpty()
        val s = tracks.firstOrNull { it.kind == TrackKind.Subtitle && it.selected }?.let(::trackLang) ?: LangPrefs.OFF
        return "$a|$s"
    }

    /** Lecture d'une valeur de [remember] : (audio, sous-titres), chacun null si absent. */
    fun recall(value: String?): Pair<String?, String?> {
        val parts = value?.split('|') ?: return null to null
        return parts.getOrNull(0)?.takeIf { it.isNotEmpty() } to parts.getOrNull(1)?.takeIf { it.isNotEmpty() }
    }
}
