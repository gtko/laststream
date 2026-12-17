package app.laststream.core.i18n

/**
 * Libellés de la page Sources et des téléchargements, repris des catalogues de l'app web (settings-sources.ts,
 * sourceCatalog.ts, sourcesTv.ts, settings-media.ts, ui/downloads.ts, downloads/viewModel.ts). Français par défaut,
 * anglais si l'interface est en anglais (`locales/en.json`).
 */
class SourcesText private constructor(val en: Boolean) {
    private fun t(fr: String, en: String) = if (this.en) en else fr

    // ---------- Page Sources ----------
    val title get() = t("Sources", "Sources")
    val lead get() = t(
        "Ta médiathèque (Plex, Jellyfin, Emby, débrideur) et tes extensions Stremio, dans une seule liste. Pour chaque titre, on cherche dans cet ordre.",
        "Your media library (Plex, Jellyfin, Emby, debrid) and your Stremio add-ons, in a single list. For each title, we search in this order.",
    )
    val add get() = t("Ajouter une source", "Add a source")
    val checkSources get() = t("Vérifier les sources", "Check sources")
    val sourcesChecked get() = t("Sources vérifiées.", "Sources checked.")
    val whatToAdd get() = t("Que veux-tu ajouter ?", "What do you want to add?")
    val searchCatalog get() = t("Chercher une source", "Search for a source")
    val empty get() = t("Aucune source pour l’instant", "No sources yet")
    val emptyHint get() = t(
        "Ajoute tes films (Plex, Jellyfin, Emby…) ou une extension Stremio avec « Ajouter une source ».",
        "Add your films (Plex, Jellyfin, Emby…) or a Stremio add-on with “Add a source”.",
    )
    fun summary(total: Int, on: Int) = if (total == 0) empty else t("$total source(s) · $on activée(s)", "$total source(s) · $on enabled")
    val orderHintMouse get() = t(
        "Pour chaque titre, on cherche dans cet ordre. Glisse une ligne ou passe par « … » pour la déplacer ; ce qui est placé sous une extension passe après les extensions.",
        "For each title, we search in this order. Drag a row or use “…” to move it; anything placed below an add-on comes after the add-ons.",
    )
    val orderHintTv get() = t(
        "Pour chaque titre, on cherche dans cet ordre. OK sur une source : l’activer, la déplacer, la configurer ou la retirer. OK maintenu : la déplacer.",
        "For each title, we search in this order. OK on a source: enable, move, configure or remove it. Hold OK: move it.",
    )
    val moveHint get() = t("▲ ▼ pour déplacer, OK pour poser", "▲ ▼ to move, OK to drop")
    fun position(n: Int) = t("Priorité $n", "Priority $n")
    fun moved(name: String, pos: Int, total: Int) = t("$name déplacée en position $pos sur $total", "$name moved to position $pos of $total")
    val enabled get() = t("activée", "enabled")
    val disabled get() = t("désactivée", "disabled")
    val enable get() = t("Activer", "Enable")
    val disable get() = t("Désactiver", "Disable")
    val move get() = t("Déplacer", "Move")
    val moveUp get() = t("Monter", "Move up")
    val moveDown get() = t("Descendre", "Move down")
    val remove get() = t("Retirer", "Remove")
    val rename get() = t("Renommer", "Rename")
    val configure get() = t("Configurer l’addon", "Configure add-on")
    val moreActions get() = t("Plus d’actions", "More actions")
    val dragHandle get() = t("Glisser pour changer la priorité", "Drag to change priority")
    val save get() = t("Enregistrer", "Save")
    val connect get() = t("Connecter", "Connect")
    val name get() = t("Nom", "Name")
    val stremioAddon get() = t("Extension Stremio", "Stremio add-on")
    val legacySource get() = t("Ancienne source (inactive)", "Legacy source (inactive)")
    val showOnHome get() = t("Catalogues sur l’accueil", "Catalogs on the home page")
    val showOnHomeHint get() = t("Ses catalogues s’affichent en rangées sur l’accueil.", "Its catalogs show as rows on the home page.")
    val statusOk get() = t("Source disponible", "Source available")
    val statusWarn get() = t("Disponible mais sans ressource « stream »", "Available but without a “stream” resource")
    val statusError get() = t("Source en erreur", "Source error")
    val statusUnknown get() = t("Pas encore testée", "Not tested yet")
    val statusLoading get() = t("Vérification…", "Checking…")
    fun titlesCount(n: Int?) = when (n) {
        null -> t("Inventaire en cours…", "Indexing…")
        0 -> t("Aucun titre reconnu", "No titles recognised")
        else -> t("$n titre(s)", "$n title(s)")
    }
    val mediaLibrary get() = t("Médiathèque", "Media library")
    val onThisDevice get() = t("Sur cet appareil", "On this device")
    val ownedOnly get() = t("Seulement ce que je possède", "Only what I own")
    val ownedOnlyHint get() = t(
        "Sans extension, l’accueil ne montre que les titres de ta médiathèque.",
        "Without add-ons, the home page only shows titles from your media library.",
    )
    val mainProfileOnly get() = t("Seul le profil principal peut changer les extensions.", "Only the main profile can change add-ons.")
    val saved get() = t("Enregistré.", "Saved.")

    // ---------- Ajout ----------
    val addonUrl get() = t("URL de l’addon", "Add-on URL")
    val addonUrlHint get() = t("https://addon.exemple/manifest.json ou stremio://…", "https://addon.example/manifest.json or stremio://…")
    val addonUrlLead get() = t("Le manifest est lu à l’ajout : nom, logo et état s’affichent.", "The manifest is read when added: name, logo and status appear.")
    val recommendedAddons get() = t("Extensions populaires", "Popular add-ons")
    val serverUrl get() = t("Adresse du serveur", "Server address")
    val serverUrlHint get() = t("http://192.168.1.20:8096", "http://192.168.1.20:8096")
    val username get() = t("Nom d’utilisateur", "Username")
    val password get() = t("Mot de passe", "Password")
    val linkOrigin get() = t("Lien direct", "Direct link")
    val apiKey get() = t("Clé d’API", "API key")
    val apiKeyLead get() = t("La clé reste sur cet appareil ; elle n’est jamais envoyée à Laststream.", "The key stays on this device; it is never sent to Laststream.")
    fun findApiKey(name: String) = t("Trouver ma clé sur $name", "Find my key on $name")
    val passwordLead get() = t("Le mot de passe n’est envoyé qu’à ton serveur ; seul son jeton reste sur l’appareil.", "The password is only sent to your server; only its token stays on the device.")
    val plexLead get() = t("Connexion avec ton compte Plex, sans saisir ton mot de passe ici.", "Sign in with your Plex account, without typing your password here.")
    fun plexCode(code: String) = t("Sur plex.tv/link, saisis le code $code, ou ouvre la page Plex pour autoriser Laststream.", "At plex.tv/link, enter the code $code, or open the Plex page to authorise Laststream.")
    val plexOpen get() = t("Ouvrir la page Plex", "Open the Plex page")
    val plexWaiting get() = t("En attente de l’autorisation Plex…", "Waiting for Plex authorisation…")
    val plexExpired get() = t("Demande d’autorisation expirée.", "Authorisation request expired.")
    val connecting get() = t("Connexion…", "Connecting…")
    val connected get() = t("Connecté", "Connected")
    val soon get() = t("Bientôt", "Soon")
    val unavailableHere get() = t("Indisponible ici", "Unavailable here")
    val directLinkLead get() = t("L’adresse d’une vidéo, lue tout de suite par le lecteur.", "The address of a video, played right away.")
    val play get() = t("Lire", "Play")

    // ---------- TV et box ----------
    val tvTitle get() = t("TV et chaînes", "TV and channels")
    val onYourNetwork get() = t("Sur ton réseau", "On your network")
    val onYourNetworkLead get() = t("Les box et tuners qui partagent leurs chaînes, trouvés tout seuls. Rien à taper.", "Boxes and tuners that share their channels, found automatically. Nothing to type.")
    val searchAgain get() = t("Chercher à nouveau", "Search again")
    val searching get() = t("Recherche…", "Searching…")
    fun channels(n: Int) = if (n == 0) t("Rien trouvé sur ce réseau", "Nothing found on this network") else t("$n chaînes", "$n channels")
    val addList get() = t("Ajouter", "Add")
    val addIptv get() = t("Ajouter une playlist IPTV", "Add an IPTV playlist")
    val iptvUrl get() = t("Lien de la playlist (M3U ou Xtream)", "Playlist link (M3U or Xtream)")
    val myLists get() = t("Mes playlists", "My playlists")

    // ---------- Erreurs ----------
    fun error(code: String?) = when (code) {
        "invalid_url" -> t("Adresse invalide.", "Invalid address.")
        "duplicate" -> t("Cette extension est déjà dans la liste.", "This add-on is already in the list.")
        "missing_fields" -> t("Remplis l’adresse et le nom d’utilisateur.", "Fill in the address and username.")
        "missing_key" -> t("Saisis la clé.", "Enter the key.")
        "denied", "http_401", "http_403" -> t("Accès refusé : vérifie les identifiants ou la clé.", "Access denied: check the credentials or key.")
        "server_unreachable", "network", "unreachable" -> t("Le serveur ne répond pas depuis cet appareil.", "The server does not respond from this device.")
        "plex_unreachable" -> t("Le serveur Plex ne répond à aucune de ses adresses depuis cet appareil.", "The Plex server does not respond on any of its addresses from this device.")
        "main_profile_only" -> mainProfileOnly
        else -> t("Une erreur est survenue.", "Something went wrong.")
    }

    // ---------- Fiche d'un titre d'extension (addonFiche.ts) ----------
    val ficheLoading get() = t("Chargement de la fiche…", "Loading the title page…")
    val ficheMissing get() = t("Cette fiche n’a pas pu être chargée.", "This title page could not be loaded.")
    val backHome get() = t("Retour à l’accueil", "Back to home")
    val playLabel get() = t("Lecture", "Play")
    val addonLabel get() = t("Addon", "Add-on")
    val noSynopsis get() = t("Pas de synopsis disponible.", "No synopsis available.")
    val searchingSources get() = t("Recherche des sources…", "Looking for sources…")
    val noAddonSource get() = t("Aucune source trouvée sur cet addon", "No source found on this add-on")
    val episodes get() = t("Épisodes", "Episodes")
    fun season(n: Int) = if (n == 0) t("Bonus", "Extras") else t("Saison $n", "Season $n")
    fun episode(n: Int?, title: String) = when {
        n == null -> title
        title.isBlank() -> t("Épisode $n", "Episode $n")
        else -> "$n. $title"
    }
    fun typeLabel(series: Boolean) = if (series) t("Série", "Series") else t("Film", "Movie")

    // ---------- Téléchargements ----------
    val downloads get() = t("Téléchargements", "Downloads")
    val download get() = t("Télécharger", "Download")
    val downloaded get() = t("Téléchargé", "Downloaded")
    val pending get() = t("En attente", "Queued")
    val running get() = t("Téléchargement en cours", "Downloading")
    fun runningPercent(p: Int?) = if (p == null) t("Téléchargement…", "Downloading…") else t("Téléchargement $p %", "Downloading $p%")
    val paused get() = t("En pause", "Paused")
    val failed get() = t("Échec", "Failed")
    val pauseAction get() = t("Mettre en pause", "Pause")
    val resumeAction get() = t("Reprendre", "Resume")
    val cancelAction get() = t("Annuler", "Cancel")
    val deleteAction get() = t("Supprimer", "Delete")
    val playOffline get() = t("Lire hors ligne", "Play offline")
    val retry get() = t("Réessayer", "Retry")
    val queue get() = t("File d’attente", "Queue")
    val history get() = t("Terminés", "Completed")
    val earlier get() = t("Plus tôt", "Earlier")
    val later get() = t("Plus tard", "Later")
    val first get() = t("En tête", "First")
    val noDownloads get() = t("Aucun téléchargement", "No downloads")
    val noDownloadsHint get() = t(
        "Sur une fiche, touche « Télécharger » : le film se regarde ensuite sans connexion, dans le lecteur.",
        "On a title page, press “Download”: you can then watch it without a connection, in the player.",
    )
    val speed get() = t("Débit", "Speed")
    val remaining get() = t("Restant", "Remaining")
    val size get() = t("Taille", "Size")
    val where get() = t("Emplacement", "Location")
    val whereDesktop get() = t("Dossier de téléchargement de l’app", "App download folder")
    val whereAndroid get() = t("Mémoire de l’appareil (dossier privé de l’app)", "Device storage (app private folder)")
    fun used(used: String) = t("$used utilisés", "$used used")
    fun free(free: String) = t("$free libres", "$free free")
    val noSourceToDownload get() = t("Aucune source à télécharger pour ce titre.", "No source to download for this title.")
    val addedToQueue get() = t("Ajouté aux téléchargements", "Added to downloads")
    fun downloadError(code: String?) = when (code) {
        "LinkExpired" -> t("Le lien a expiré. Le téléchargement reprendra avec un lien neuf.", "The link expired. The download will resume with a fresh link.")
        "ResolveFailed" -> t("Impossible d’obtenir le fichier pour le moment.", "Unable to get the file right now.")
        "Content" -> t("Ce flux ne peut pas être téléchargé.", "This stream cannot be downloaded.")
        "Network" -> t("Connexion interrompue. Le téléchargement reprendra quand le réseau reviendra.", "Connection lost. The download will resume when the network is back.")
        "RangeMismatch" -> t("Le fichier a changé pendant le téléchargement. Relance-le.", "The file changed during the download. Start it again.")
        "QuotaExceeded" -> t("Limite d’espace atteinte. Supprime des téléchargements.", "Space limit reached. Delete some downloads.")
        "StoreFull" -> t("Le stockage de l’appareil est plein.", "The device storage is full.")
        "StoreFailed" -> t("Impossible d’écrire le fichier sur l’appareil.", "Unable to write the file on the device.")
        "Cancelled" -> t("Téléchargement annulé.", "Download cancelled.")
        else -> t("Le téléchargement a échoué.", "The download failed.")
    }

    // ---------- Lecture selon les sources ----------
    val noSourceTrailer get() = t("Aucune source : la bande-annonce est lue à la place.", "No source: the trailer plays instead.")
    val notOwned get() = t("Pas dans ta médiathèque", "Not in your media library")

    companion object {
        private val FR = SourcesText(false)
        private val EN = SourcesText(true)

        /** Libellés de la langue en vigueur (`Strings.current`). */
        val current: SourcesText get() = of(Strings.current.code)
        fun of(code: String): SourcesText = if (code == "en") EN else FR
    }
}

/** Textes de « Que veux-tu ajouter ? » (sourceCatalog.ts) : catégories, noms et descriptions par identifiant. */
object SourceCatalogText {
    private val NAMES = mapOf(
        "folder" to ("Un dossier ou un NAS" to "A folder or a NAS"), "share" to ("Partage réseau" to "Network share"),
        "link" to ("Lien direct" to "Direct link"), "stremio" to ("Extension Stremio" to "Stremio add-on"),
        "m3u" to ("Liste IPTV (M3U)" to "IPTV list (M3U)"),
    )
    private val CATEGORIES = mapOf(
        "files" to ("Tes fichiers" to "Your files"), "servers" to ("Serveurs de médias" to "Media servers"),
        "cloud" to ("Stockage en ligne" to "Cloud storage"), "addons" to ("Extensions et débrideurs" to "Add-ons and debrid services"),
        "tv" to ("TV en direct" to "Live TV"),
    )
    private val BRANDS = mapOf(
        "plex" to "Plex", "jellyfin" to "Jellyfin", "emby" to "Emby", "kodi" to "Kodi", "gdrive" to "Google Drive", "onedrive" to "OneDrive",
        "dropbox" to "Dropbox", "pcloud" to "pCloud", "nextcloud" to "Nextcloud", "realdebrid" to "Real-Debrid", "alldebrid" to "AllDebrid", "torbox" to "TorBox", "premiumize" to "Premiumize",
    )
    private val DESCS = mapOf(
        "folder" to ("Les vidéos de cet ordinateur, d’un disque externe ou d’un NAS." to "Videos on this computer, an external drive or a NAS."),
        "share" to ("Ton NAS, ta box ou ton serveur, en WebDAV, FTP ou SMB." to "Your NAS, box or server, over WebDAV, FTP or SMB."),
        "link" to ("L’adresse d’une vidéo, lue tout de suite." to "The address of a video, played right away."),
        "plex" to ("Connexion avec ton compte Plex, sans saisir ton mot de passe ici." to "Sign in with your Plex account, without typing your password here."),
        "jellyfin" to ("L’adresse de ton serveur, ton nom d’utilisateur et ton mot de passe." to "Your server address, username and password."),
        "emby" to ("L’adresse de ton serveur, ton nom d’utilisateur et ton mot de passe." to "Your server address, username and password."),
        "kodi" to ("La bibliothèque de ton Kodi : ses films et séries." to "Your Kodi library: its films and shows."),
        "stremio" to ("L’adresse d’une extension (addon) : elle cherche des sources pour chaque titre." to "The address of an add-on: it finds sources for each title."),
        "realdebrid" to ("Les films et séries déjà dans ton compte, lus tout de suite." to "Films and shows already in your account, played right away."),
        "m3u" to ("L’adresse d’une playlist M3U, ou ta box trouvée sur le réseau." to "The address of an M3U playlist, or your box found on the network."),
        "cloud" to ("Les vidéos de ton stockage en ligne, avec ton compte." to "Videos from your cloud storage, with your account."),
    )

    fun category(id: String, en: Boolean): String = CATEGORIES[id]?.let { if (en) it.second else it.first } ?: id
    fun name(id: String, en: Boolean): String = BRANDS[id] ?: NAMES[id]?.let { if (en) it.second else it.first } ?: id
    fun description(id: String, en: Boolean): String {
        val key = when (id) {
            "alldebrid", "torbox", "premiumize" -> "realdebrid"
            "gdrive", "onedrive", "dropbox", "pcloud", "nextcloud" -> "cloud"
            else -> id
        }
        return DESCS[key]?.let { if (en) it.second else it.first }.orEmpty()
    }
    fun offNote(id: String, en: Boolean): String =
        if (id == "folder") (if (en) "Available in the desktop app (Windows, Linux): a phone or a TV cannot read your folders." else "Disponible dans l’app ordinateur (Windows, Linux) : un téléphone ou une TV ne peut pas lire tes dossiers.")
        else ""
}
