package app.laststream.core.i18n

/**
 * Libellés de « Qui est à l'écran ? » (reconnaissance des visages au lecteur), repris des catalogues de l'app web
 * (apps/web/src/player/whoView.ts, sessionWho.ts). Français par défaut, anglais si l'interface est en anglais.
 * Les `{clé}` se remplacent avec [fill].
 */
class WhoStrings private constructor(private val en: Boolean) {
    private fun t(fr: String, en: String) = if (this.en) en else fr

    val title get() = t("Qui est à l’écran ?", "Who’s on screen?")
    val looking get() = t("Je regarde qui est à l’écran…", "Looking at who’s on screen…")
    val preparing get() = t("Préparation de la reconnaissance (environ {mb} Mo, la première fois seulement)…", "Getting face recognition ready (about {mb} MB, first time only)…")
    val preparingPct get() = t("Préparation de la reconnaissance… {pct} %", "Getting face recognition ready… {pct}%")
    val comparing get() = t("Je compare au casting ({done} sur {total})…", "Comparing with the cast ({done} of {total})…")
    val refining get() = t("Je vérifie avec d’autres photos…", "Double-checking with more photos…")
    val noFace get() = t("Aucun visage assez net sur cette image.", "No face is clear enough in this frame.")
    val failed get() = t("La reconnaissance n’a pas abouti. Réessaie sur une autre image.", "Recognition didn’t work. Try again on another frame.")
    val recognized get() = t("{n} acteur(s) reconnu(s)", "{n} actor(s) recognized")
    val uncertain get() = t("{n} visage(s) incertain(s)", "{n} uncertain face(s)")
    val unknown get() = t("Non identifié", "Unidentified")
    val profile get() = t("De profil", "In profile")
    val likeness get() = t("Ressemblance {pct} %", "Likeness {pct}%")
    val maybe get() = t("Peut-être", "Maybe")
    val notThisOne get() = t("Ce n’est pas la bonne personne ?", "Not the right person?")
    val filmography get() = t("Filmographie", "Filmography")
    val wholeCast get() = t("Voir tout le casting", "See the whole cast")
    val close get() = t("Fermer", "Close")
    val previous get() = t("Visage précédent", "Previous face")
    val next get() = t("Visage suivant", "Next face")
    val privacy get() = t("Analyse faite sur ton appareil : l’image n’est ni envoyée ni gardée.", "Analysis done on your device: the image is neither sent nor kept.")
    val animated get() = t("Dessin animé : je ne reconnais pas les visages dessinés. Voici les personnages et leurs voix.", "Animation: I can’t recognize drawn faces. Here are the characters and their voices.")
    val voiceOf get() = t("Voix : {name}", "Voice: {name}")
    val playedBy get() = t("Joué par {name}", "Played by {name}")
    val lookingChars get() = t("Je cherche les personnages…", "Looking for the characters…")
    val preparingChars get() = t("Je prépare les personnages ({done} sur {total})…", "Getting the characters ready ({done} of {total})…")
    val charsRecognized get() = t("{n} personnage(s) reconnu(s)", "{n} character(s) recognized")
    val animatedNone get() = t(
        "Dessin animé : je ne reconnais aucun personnage avec certitude. Le casting du titre montre les personnages et leurs voix.",
        "Animation: I can’t recognize any character for sure. The title’s cast shows the characters and their voices.",
    )
    val analyze get() = t("Analyser l’image", "Analyze the frame")
    val autoOnPause get() = t("Analyser à la pause", "Analyze when paused")
    val lowEndOff get() = t("Coupé sur cet appareil pour garder la lecture fluide.", "Turned off on this device to keep playback smooth.")
    val pressI get() = t("Touche I : qui est à l’écran", "Press I: who’s on screen")

    /** Ligne d'état après analyse : reconnus, incertains, ou aucun visage. */
    fun summary(named: Int, unsure: Int): String = when {
        named == 0 && unsure == 0 -> noFace
        unsure == 0 -> fill(recognized, "n" to named)
        named == 0 -> fill(uncertain, "n" to unsure)
        else -> fill(recognized, "n" to named) + " · " + fill(uncertain, "n" to unsure)
    }

    companion object {
        private val FR = WhoStrings(false)
        private val EN = WhoStrings(true)

        /** Catalogue d'une langue d'interface (`fr`, `en`…). */
        fun forCode(code: String?): WhoStrings = if (code?.lowercase()?.startsWith("en") == true) EN else FR

        /** Catalogue de la langue en vigueur. */
        val current: WhoStrings get() = forCode(Strings.current.code)
    }
}
