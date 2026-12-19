package app.laststream.core.i18n

/** Libellés des bandes-annonces et des aperçus vidéo (catalogue du web : modal.ts, heroVideo.ts, preview.ts, tvPeek.ts). */
class TrailerText private constructor(val en: Boolean) {
    private fun t(fr: String, en: String) = if (this.en) en else fr

    val unavailable get() = t("Bande-annonce indisponible", "Trailer unavailable")
    fun title(name: String) = t("Bande-annonce : $name", "Trailer: $name")
    val close get() = t("Fermer", "Close")
    val pause get() = t("Pause", "Pause")
    val play get() = t("Lecture", "Play")
    val soundOn get() = t("Activer le son", "Turn sound on")
    val soundOff get() = t("Couper le son", "Mute")
    val background get() = t("Bande-annonce en arrière-plan, sans son", "Background trailer, muted")
    val preview get() = t("Aperçu vidéo sans son", "Muted video preview")
    fun countdown(left: Int) = t("Lecture dans $left s", "Playing in $left s")
    val cancel get() = t("Annuler", "Cancel")
    val opening get() = t("Ouverture de YouTube…", "Opening YouTube…")

    companion object {
        val current: TrailerText get() = of(Strings.current)
        fun of(s: UiStrings): TrailerText = TrailerText(s.code == "en")
    }
}
