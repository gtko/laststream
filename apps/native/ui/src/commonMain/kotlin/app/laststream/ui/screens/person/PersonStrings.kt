package app.laststream.ui.screens.person

import app.laststream.core.i18n.Strings

/** Texte selon la langue de l'interface : anglais si l'interface est en anglais, français sinon. */
internal fun tx(fr: String, en: String): String = if (Strings.current.code == "en") en else fr

/** Libellés propres à la fiche personne. */
internal object PersonText {
    val follow: String get() = tx("Suivre", "Follow")
    val unfollow: String get() = tx("Ne plus suivre", "Unfollow")
    val readMore: String get() = tx("Lire la suite", "Read more")
    val readLess: String get() = tx("Réduire", "Show less")
    val loadError: String get() = tx("Cette fiche personne n’a pas pu être chargée.", "This person page could not be loaded.")
}
