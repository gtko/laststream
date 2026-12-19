package app.laststream.core.model

/** Règles d'une note (services/core `cleanNoteBody`) : texte de 1 à 140 caractères, emoji court ; pures, testées. */
object NoteRules {
    const val MAX_TEXT = 140

    /** Corps nettoyé, ou null s'il est refusé. */
    fun clean(body: String, emoji: Boolean): String? {
        val t = body.trim()
        if (t.isEmpty()) return null
        if (emoji) return t.takeIf { it.length <= 16 && !it.any { c -> c.isLetterOrDigit() } }
        return t.takeIf { it.codePointCount() <= MAX_TEXT }
    }

    private fun String.codePointCount(): Int {
        var n = 0
        var i = 0
        while (i < length) { i += if (this[i].isHighSurrogate() && i + 1 < length) 2 else 1; n++ }
        return n
    }
}
