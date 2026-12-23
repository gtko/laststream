package app.laststream.core.model

/** Nature d'un retour : le forum range les bugs et les idées dans leur catégorie. */
enum class FeedbackKind { Bug, Idea }

/** Retour envoyé depuis l'app (`POST /user/forum/feedback`), texte déjà nettoyé : voir [of]. */
data class FeedbackReport(val kind: FeedbackKind, val message: String, val version: String? = null, val platform: String? = null) {
    companion object {
        private const val MAX_MESSAGE = 4000
        private val LINK = Regex("""\b[a-z][a-z0-9+.-]*:\S+""", RegexOption.IGNORE_CASE)
        private val EMAIL = Regex("""[^\s@]+@[^\s@]+\.[^\s@]+""")
        private val VERSION = Regex("^[0-9A-Za-z.+-]{1,32}$")

        /** Motif en tête puis message, sans lien (une adresse de source contient souvent une clé) ni e-mail. */
        fun of(kind: FeedbackKind, reason: String, message: String, version: String?, platform: String?) = FeedbackReport(
            kind,
            listOf(if (reason.isBlank()) "" else "$reason.", scrub(message.trim())).filter { it.isNotEmpty() }.joinToString(" ").take(MAX_MESSAGE),
            version?.takeIf(VERSION::matches),
            platform,
        )

        fun scrub(text: String): String = text.replace(EMAIL, "[e-mail]").replace(LINK, "[lien]")
    }
}
