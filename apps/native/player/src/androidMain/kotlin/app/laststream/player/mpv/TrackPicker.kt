package app.laststream.player.mpv

import app.laststream.player.Track
import app.laststream.player.TrackKind

/**
 * Choix automatique des pistes au chargement d'un fichier, selon les langues préférées de `LoadOptions`.
 *
 * - Audio : première langue préférée présente (piste par défaut d'abord, commentaires en dernier) ; sinon la piste par
 *   défaut du fichier ; sinon la première.
 * - Sous-titres : si l'audio retenu est dans une langue de sous-titres préférée (on comprend ce qu'on entend), seulement la
 *   piste « forcé » de cette langue (panneaux, dialogues étrangers) ; sinon la première langue de sous-titres préférée
 *   présente en piste complète, à défaut sa piste forcée ; sans préférence, la piste forcée de la langue de l'audio.
 *
 * Fonctions pures, testées (TrackPickerTest).
 */
internal object TrackPicker {
    /** Pistes à sélectionner : id mpv, ou null pour « aucune » (sous-titres) / « laisser mpv » (audio). */
    data class Choice(val audioId: Int?, val subtitleId: Int?)

    fun pick(tracks: List<Track>, audioLanguages: List<String>, subtitleLanguages: List<String>): Choice {
        val audio = pickAudio(tracks.filter { it.kind == TrackKind.Audio }, audioLanguages)
        val subs = tracks.filter { it.kind == TrackKind.Subtitle }
        return Choice(audio?.id, pickSubtitle(subs, audio?.language, subtitleLanguages)?.id)
    }

    fun pickAudio(audio: List<Track>, prefs: List<String>): Track? {
        if (audio.isEmpty()) return null
        for (pref in prefs.mapNotNull(::normalize).distinct()) {
            val matches = audio.filter { normalize(it.language) == pref }
            if (matches.isNotEmpty()) return matches.minWith(compareBy<Track>({ isCommentary(it) }, { !it.default }))
        }
        return audio.firstOrNull { it.default && !isCommentary(it) } ?: audio.firstOrNull { !isCommentary(it) } ?: audio.first()
    }

    fun pickSubtitle(subs: List<Track>, audioLanguage: String?, prefs: List<String>): Track? {
        val audioLang = normalize(audioLanguage)
        val wanted = prefs.mapNotNull(::normalize).distinct()
        fun forcedIn(lang: String?) = if (lang == null) null else subs.firstOrNull { normalize(it.language) == lang && isForced(it) }
        fun fullIn(lang: String) = subs.filter { normalize(it.language) == lang && !isForced(it) }
            .minByOrNull { if (isSdh(it)) 1 else 0 }
        if (audioLang != null && audioLang in wanted) return forcedIn(audioLang)
        for (lang in wanted) {
            fullIn(lang)?.let { return it }
            forcedIn(lang)?.let { return it }
        }
        return forcedIn(audioLang)
    }

    /** Piste « forcé » : drapeau du conteneur, ou titre qui le dit (beaucoup de fichiers n'ont pas le drapeau). */
    fun isForced(t: Track): Boolean {
        if (t.forced) return true
        val title = t.title?.lowercase() ?: return false
        return "forced" in title || "forcé" in title
    }

    private fun isSdh(t: Track): Boolean {
        val title = t.title?.lowercase() ?: return false
        return "sdh" in title || "malentendant" in title || "cc" == title.trim()
    }

    private fun isCommentary(t: Track): Boolean {
        val title = t.title?.lowercase() ?: return false
        return "comment" in title
    }

    /** Codes ISO 639-2 (B et T) vers 639-1, pour les langues courantes d'un catalogue. */
    private val ISO3: Map<String, String> = mapOf(
        "fre" to "fr", "fra" to "fr", "eng" to "en", "spa" to "es", "ger" to "de", "deu" to "de", "ita" to "it",
        "por" to "pt", "jpn" to "ja", "kor" to "ko", "chi" to "zh", "zho" to "zh", "ara" to "ar", "rus" to "ru",
        "dut" to "nl", "nld" to "nl", "pol" to "pl", "tur" to "tr", "swe" to "sv", "dan" to "da", "nor" to "no",
        "nob" to "no", "nno" to "no", "fin" to "fi", "gre" to "el", "ell" to "el", "heb" to "he", "hin" to "hi",
        "cze" to "cs", "ces" to "cs", "hun" to "hu", "rum" to "ro", "ron" to "ro", "ukr" to "uk", "tha" to "th",
        "vie" to "vi", "ind" to "id", "may" to "ms", "msa" to "ms", "cat" to "ca", "bul" to "bg", "hrv" to "hr",
        "srp" to "sr", "slo" to "sk", "slk" to "sk", "slv" to "sl", "per" to "fa", "fas" to "fa", "tam" to "ta",
    )

    /** Code de langue comparable : `fr`, `fre`, `fra`, `fr-FR`, `FR` → `fr` ; null si absent ou indéterminé. */
    fun normalize(code: String?): String? {
        val c = code?.trim()?.lowercase()?.substringBefore('-')?.substringBefore('_') ?: return null
        if (c.isEmpty() || c in UNDETERMINED) return null
        return ISO3[c] ?: c
    }

    /** Codes ISO 639-2 sans langue précise : indéterminée, multiple, sans contenu linguistique, non codée. */
    private val UNDETERMINED = setOf("und", "mul", "zxx", "mis")
}
