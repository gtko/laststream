package app.laststream.ui.shell

import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.UiStrings

/**
 * Libellés de la coque et des écrans de navigation absents du catalogue partagé (`core` i18n), repris des catalogues de
 * l'app web (auth-ui.ts, qrLogin.ts, search.ts, libraryPage.ts…). Français par défaut, anglais si l'interface est en anglais.
 */
class ShellText private constructor(val s: UiStrings, private val en: Boolean) {
    private fun t(fr: String, en: String) = if (this.en) en else fr

    // Démarrage
    val serverDown get() = t("Serveur Laststream injoignable. Vérifie ta connexion puis réessaie.", "Laststream server unreachable. Check your connection and try again.")

    // Connexion
    val signInTitle get() = t("Connexion", "Sign in")
    val signInLead get() = t("Retrouve tes profils, ta bibliothèque et ta progression.", "Get back your profiles, library and progress.")
    val usernameHint get() = t("ex. camille", "e.g. camille")
    val signingIn get() = t("Connexion en cours…", "Signing in…")
    val withPhone get() = t("Se connecter avec mon téléphone", "Sign in with my phone")
    val or get() = t("ou", "or")
    val inviteNote get() = t(
        "Pas encore de compte ? Les comptes se créent sur invitation : demande un lien à un ami déjà inscrit.",
        "No account yet? Accounts are created by invitation: ask a friend who already has one for a link.",
    )
    val haveInvite get() = t("J’ai un lien d’invitation", "I have an invite link")
    val demoNote get() = t("Envie de voir d’abord ? Parcours l’app avec des films libres.", "Want a look first? Browse the app with free films.")
    val tryDemo get() = t("Essayer la démo", "Try the demo")
    val showPassword get() = t("Afficher le mot de passe", "Show password")
    val hidePassword get() = t("Masquer le mot de passe", "Hide password")
    val qrLead get() = t(
        "Pas de mot de passe à taper : ton téléphone, déjà connecté à Laststream, connecte cet appareil.",
        "No password to type: your phone, already signed in to Laststream, signs this device in.",
    )
    val qrStep2 get() = t("Sur ton téléphone connecté à Laststream, touche « Connecter ».", "On your phone signed in to Laststream, tap “Connect”.")
    val qrAlt get() = t(
        "Ou dans Laststream sur ton téléphone : Réglages, Lecture, « Connecter un appareil », puis saisis ce code :",
        "Or in Laststream on your phone: Settings, Playback, “Connect a device”, then enter this code:",
    )
    val useCredentials get() = t("Utiliser mon nom d’utilisateur et mon mot de passe", "Use my username and password")
    val fillBoth get() = t("Saisis ton nom d’utilisateur et ton mot de passe.", "Enter your username and password.")

    // Profils
    val kidTag get() = t("Enfant", "Kid")
    val pinOf: (String) -> String get() = { name -> t("Code de $name", "$name’s code") }
    val digitsTyped: (Int) -> String get() = { n -> t("$n chiffres saisis", "$n digits entered") }
    val erase get() = t("Effacer", "Erase")
    val locked get() = t("verrouillé", "locked")

    // Navigation
    val explore get() = t("Explorer", "Explore")
    val library get() = t("Bibliothèque", "Library")
    val pressAgainToExit get() = t("Appuie encore sur Retour pour quitter Laststream", "Press Back again to exit Laststream")
    val profileAndAccount get() = t("Profil et compte", "Profile and account")
    val menu get() = t("Menu", "Menu")

    // Accueil
    val featured get() = t("À la une", "Featured")
    val heroPlay get() = t("Lecture", "Play")
    val trendingRank: (Int, Boolean) -> String get() = { n, series -> t("Tendance n°$n · " + (if (series) "Série" else "Film"), "Trending #$n · " + (if (series) "Show" else "Movie")) }
    val movie get() = t("Film", "Movie")
    val show get() = t("Série", "Show")
    val catalogDown get() = t("Le catalogue ne répond pas.", "The catalog is not responding.")
    val nothingHere get() = t("Rien à voir ici pour le moment.", "Nothing to see here for now.")
    val leftMinutes: (Int) -> String get() = { m -> t("reste $m min", "$m min left") }
    fun scoreLabel(score: Double): String = when {
        score >= 8 -> t("Excellent", "Excellent")
        score >= 7 -> t("Très bien", "Very good")
        score >= 6 -> t("Bien", "Good")
        score >= 5 -> t("Mitigé", "Mixed")
        else -> t("Décevant", "Disappointing")
    }

    // Recherche
    val searchPlaceholder get() = t("Films, séries, personnalités…", "Movies, shows, people…")
    val searchHint get() = t("Un titre, une personnalité, une réplique, ou le film décrit avec tes mots.", "A title, a person, a quote, or the film described in your own words.")
    val results get() = t("Résultats", "Results")
    val searching get() = t("Recherche…", "Searching…")

    // Ma liste
    val myListLead get() = t("Films et séries à voir bientôt", "Movies and shows to watch soon")
    val all get() = t("Tout", "All")
    val myListEmpty get() = t(
        "Rien dans ta liste pour l’instant. Sur une fiche, touche « Ajouter à ma liste ».",
        "Nothing in your list yet. On a title page, press “Add to my list”.",
    )

    companion object {
        /** Libellés de la langue en vigueur (`Strings.current`). */
        val current: ShellText get() = of(Strings.current)
        fun of(s: UiStrings): ShellText = ShellText(s, s.code == "en")
    }
}
