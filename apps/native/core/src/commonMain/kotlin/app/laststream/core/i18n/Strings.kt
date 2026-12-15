package app.laststream.core.i18n

/** Clé des paramètres de la langue d'interface choisie (`fr`, `en`), par profil (`laststream.uiLang.<id>`) ou pour l'appareil. */
const val UI_LANG_SETTING = "laststream.uiLang"

/**
 * Libellés d'interface en français et en anglais, repris tels quels des catalogues de l'app web (apps/web/src/i18n : clé
 * française, traduction de `locales/en.json`). Les écrans lisent `Strings.current` (ou un `UiStrings` passé en paramètre).
 */
data class UiStrings(
    val code: String,
    // Navigation
    val home: String,
    val movies: String,
    val series: String,
    val documentaries: String,
    val search: String,
    val myList: String,
    val settings: String,
    val profile: String,
    val profiles: String,
    val whoIsWatching: String,
    val switchProfile: String,
    val manageProfiles: String,
    val addProfile: String,
    val kids: String,
    val kidsProfile: String,
    val trending: String,
    val trendingThisWeek: String,
    val newReleases: String,
    val continueWatching: String,
    val seeAll: String,
    val demo: String,
    // Boutons
    val play: String,
    val resume: String,
    val trailer: String,
    val moreInfo: String,
    val addToMyList: String,
    val inMyList: String,
    val removeFromContinue: String,
    val retry: String,
    val cancel: String,
    val close: String,
    val back: String,
    val confirm: String,
    val ok: String,
    val next: String,
    val later: String,
    val continueLabel: String,
    val unlock: String,
    // Fiche
    val season: String,
    val episodes: String,
    val cast: String,
    val similarTitles: String,
    val synopsis: String,
    val genres: String,
    val duration: String,
    val directing: String,
    val created: String,
    val untitled: String,
    val allAudiences: String,
    val watched: String,
    val markAsWatched: String,
    val sources: String,
    val searchingSources: String,
    val noSourceForTitle: String,
    val notYetStreaming: String,
    val statusReleased: String,
    val statusReturning: String,
    val statusEnded: String,
    val statusCanceled: String,
    val statusInProduction: String,
    val statusPostProduction: String,
    val statusPlanned: String,
    val statusRumored: String,
    // Lecteur
    val pause: String,
    val subtitles: String,
    val audio: String,
    val quality: String,
    val nextEpisode: String,
    val skipIntro: String,
    val skipRecap: String,
    val playbackSpeed: String,
    val cannotPlay: String,
    val nowPlaying: String,
    val originalVersion: String,
    // Réglages
    val language: String,
    val interfaceLanguage: String,
    val accountRegion: String,
    val theme: String,
    val originalTitles: String,
    // Connexion
    val signIn: String,
    val signOut: String,
    val username: String,
    val password: String,
    val signInWithPhone: String,
    val scanQr: String,
    val waitingForPhone: String,
    val signInCode: String,
    val signInQr: String,
    val profilePin: String,
    val pinFourDigits: String,
    // Erreurs
    val error: String,
    val somethingWentWrong: String,
    val serverUnreachable: String,
    val wrongCredentials: String,
    val wrongPassword: String,
    val tooManyAttempts: String,
    val sessionExpired: String,
    val codeExpired: String,
    val loading: String,
    val noResults: String,
    val noTitles: String,
    // Modèles avec paramètres ({n}, {episode})
    private val seasonN: String,
    private val episodeN: String,
    private val minutesN: String,
    private val seasonsOne: String,
    private val seasonsOther: String,
) {
    fun seasonNumber(n: Int): String = seasonN.replace("{n}", n.toString())
    fun episodeNumber(n: Int): String = episodeN.replace("{episode}", n.toString())
    fun minutes(n: Int): String = minutesN.replace("{n}", n.toString())
    fun seasonCount(n: Int): String = (if (n == 1) seasonsOne else seasonsOther).replace("{n}", n.toString())

    /** Statut TMDB (« Returning Series »…) en clair, la valeur brute si inconnue. */
    fun status(tmdbStatus: String?): String? = when (tmdbStatus) {
        null, "" -> null
        "Released" -> statusReleased
        "Returning Series" -> statusReturning
        "Ended" -> statusEnded
        "Canceled" -> statusCanceled
        "In Production" -> statusInProduction
        "Post Production" -> statusPostProduction
        "Planned" -> statusPlanned
        "Rumored" -> statusRumored
        else -> tmdbStatus
    }

    /** Message à afficher pour un code d'erreur `ApiException.code`. */
    fun errorMessage(code: String?): String = when (code) {
        "invalid_credentials" -> wrongCredentials
        "invalid_password", "invalid_pin" -> wrongPassword
        "rate_limited" -> tooManyAttempts
        "unauthorized" -> sessionExpired
        "code_expired", "code_invalid" -> codeExpired
        "network" -> serverUnreachable
        "pin_required" -> profilePin
        else -> somethingWentWrong
    }
}

object Strings {
    val fr = UiStrings(
        code = "fr",
        home = "Accueil", movies = "Films", series = "Séries", documentaries = "Documentaires", search = "Rechercher",
        myList = "Ma liste", settings = "Réglages", profile = "Profil", profiles = "Profils", whoIsWatching = "Qui regarde ?",
        switchProfile = "Changer de profil", manageProfiles = "Gérer les profils", addProfile = "Ajouter un profil",
        kids = "Enfants", kidsProfile = "Profil enfant", trending = "Tendances", trendingThisWeek = "Tendances de la semaine",
        newReleases = "Nouveautés", continueWatching = "Reprendre la lecture", seeAll = "Tout voir", demo = "Démo",
        play = "Lire", resume = "Reprendre", trailer = "Bande-annonce", moreInfo = "Plus d’infos",
        addToMyList = "Ajouter à ma liste", inMyList = "✓ Dans ma liste",
        removeFromContinue = "Retirer de « Reprendre la lecture »", retry = "Réessayer", cancel = "Annuler", close = "Fermer",
        back = "Retour", confirm = "Valider", ok = "OK", next = "Suivant", later = "Plus tard", continueLabel = "Continuer",
        unlock = "Déverrouiller",
        season = "Saison", episodes = "Épisodes", cast = "Casting", similarTitles = "Titres similaires", synopsis = "Synopsis",
        genres = "Genres", duration = "Durée", directing = "Réalisation", created = "Création", untitled = "Sans titre",
        allAudiences = "Tous publics", watched = "Vu", markAsWatched = "Marquer comme vu", sources = "Sources",
        searchingSources = "Recherche des sources…", noSourceForTitle = "Aucune source trouvée pour ce titre",
        notYetStreaming = "Pas encore disponible en streaming.",
        statusReleased = "Sorti", statusReturning = "En cours", statusEnded = "Terminée", statusCanceled = "Annulée",
        statusInProduction = "En production", statusPostProduction = "En postproduction", statusPlanned = "Prévu",
        statusRumored = "Rumeur",
        pause = "Pause", subtitles = "Sous-titres", audio = "Audio", quality = "Qualité", nextEpisode = "Épisode suivant",
        skipIntro = "Passer l’intro", skipRecap = "Passer le récap", playbackSpeed = "Vitesse de lecture",
        cannotPlay = "Lecture impossible", nowPlaying = "Lecture en cours", originalVersion = "Version originale",
        language = "Langue", interfaceLanguage = "Langue de l’interface", accountRegion = "Région du compte", theme = "Thème",
        originalTitles = "Titres originaux",
        signIn = "Se connecter", signOut = "Se déconnecter", username = "Nom d’utilisateur", password = "Mot de passe",
        signInWithPhone = "Connexion avec ton téléphone",
        scanQr = "Scanne ce QR code avec l’appareil photo de ton téléphone.",
        waitingForPhone = "En attente de ton téléphone…", signInCode = "Code de connexion", signInQr = "QR code de connexion",
        profilePin = "Code PIN du profil", pinFourDigits = "Le code PIN compte 4 chiffres.",
        error = "Erreur", somethingWentWrong = "Une erreur est survenue.", serverUnreachable = "Serveur injoignable.",
        wrongCredentials = "Nom d’utilisateur ou mot de passe incorrect.", wrongPassword = "Mot de passe incorrect.",
        tooManyAttempts = "Trop de tentatives : réessaie dans un instant.", sessionExpired = "Session expirée : reconnecte-toi.",
        codeExpired = "Le code a expiré. Recommence.", loading = "Chargement…", noResults = "Aucun résultat.",
        noTitles = "Aucun titre",
        seasonN = "Saison {n}", episodeN = "Épisode {episode}", minutesN = "{n} min",
        seasonsOne = "{n} saison", seasonsOther = "{n} saisons",
    )

    val en = UiStrings(
        code = "en",
        home = "Home", movies = "Movies", series = "Shows", documentaries = "Documentaries", search = "Search",
        myList = "My list", settings = "Settings", profile = "Profile", profiles = "Profiles", whoIsWatching = "Who’s watching?",
        switchProfile = "Switch profile", manageProfiles = "Manage profiles", addProfile = "Add a profile",
        kids = "Kids", kidsProfile = "Kids profile", trending = "Trending", trendingThisWeek = "Trending this week",
        newReleases = "New releases", continueWatching = "Continue watching", seeAll = "See all", demo = "Demo",
        play = "Play", resume = "Resume", trailer = "Trailer", moreInfo = "More info",
        addToMyList = "Add to my list", inMyList = "✓ In my list",
        removeFromContinue = "Remove from “Continue watching”", retry = "Try again", cancel = "Cancel", close = "Close",
        back = "Back", confirm = "Confirm", ok = "OK", next = "Next", later = "Later", continueLabel = "Continue",
        unlock = "Unlock",
        season = "Season", episodes = "Episodes", cast = "Cast", similarTitles = "Similar titles", synopsis = "Synopsis",
        genres = "Genres", duration = "Duration", directing = "Directing", created = "Created", untitled = "Untitled",
        allAudiences = "All audiences", watched = "Watched", markAsWatched = "Mark as watched", sources = "Sources",
        searchingSources = "Searching for sources…", noSourceForTitle = "No source found for this title",
        notYetStreaming = "Not available for streaming yet.",
        statusReleased = "Released", statusReturning = "In progress", statusEnded = "Finished", statusCanceled = "Canceled",
        statusInProduction = "In production", statusPostProduction = "In post-production", statusPlanned = "Planned",
        statusRumored = "Rumored",
        pause = "Pause", subtitles = "Subtitles", audio = "Audio", quality = "Quality", nextEpisode = "Next episode",
        skipIntro = "Skip intro", skipRecap = "Skip recap", playbackSpeed = "Playback speed",
        cannotPlay = "Cannot play", nowPlaying = "Now playing", originalVersion = "Original version",
        language = "Language", interfaceLanguage = "Interface language", accountRegion = "Account region", theme = "Theme",
        originalTitles = "Original titles",
        signIn = "Sign in", signOut = "Sign out", username = "Username", password = "Password",
        signInWithPhone = "Sign in with your phone",
        scanQr = "Scan this QR code with your phone’s camera.",
        waitingForPhone = "Waiting for your phone…", signInCode = "Sign-in code", signInQr = "Sign-in QR code",
        profilePin = "Profile PIN code", pinFourDigits = "The PIN code has 4 digits.",
        error = "Error", somethingWentWrong = "Something went wrong.", serverUnreachable = "Server unreachable.",
        wrongCredentials = "Wrong username or password.", wrongPassword = "Wrong password.",
        tooManyAttempts = "Too many attempts: try again in a moment.", sessionExpired = "Session expired: sign in again.",
        codeExpired = "The code expired. Please try again.", loading = "Loading…", noResults = "No results.",
        noTitles = "No titles",
        seasonN = "Season {n}", episodeN = "Episode {episode}", minutesN = "{n} min",
        seasonsOne = "{n} season", seasonsOther = "{n} seasons",
    )

    /** Langue choisie, en vigueur pour toute l'interface (mise à jour au choix du profil). */
    var current: UiStrings = forLanguage(systemLanguage())

    /** Catalogue d'une langue (`fr`, `fr-CA`, `en-US`…) : anglais pour l'anglais, français sinon (langue de référence). */
    fun forLanguage(tag: String?): UiStrings = if (tag?.lowercase()?.startsWith("en") == true) en else fr

    /** Choix de la langue : celle du profil si elle est réglée, sinon celle du système. */
    fun resolve(profileLang: String?, systemLang: String? = systemLanguage()): UiStrings =
        forLanguage(profileLang?.takeIf { it.isNotBlank() } ?: systemLang)
}

/** Langue du système (code ISO 639-1, ex. `fr`). */
expect fun systemLanguage(): String
