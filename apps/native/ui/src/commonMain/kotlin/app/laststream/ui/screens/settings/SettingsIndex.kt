package app.laststream.ui.screens.settings

import app.laststream.core.i18n.Strings
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.settings.SettingsSection.Account
import app.laststream.ui.screens.settings.SettingsSection.Appearance
import app.laststream.ui.screens.settings.SettingsSection.Device
import app.laststream.ui.screens.settings.SettingsSection.Family
import app.laststream.ui.screens.settings.SettingsSection.Home
import app.laststream.ui.screens.settings.SettingsSection.Languages
import app.laststream.ui.screens.settings.SettingsSection.Playback
import app.laststream.ui.screens.settings.SettingsSection.Sources

/**
 * Index de la recherche des Réglages : libellés (identiques à ceux des lignes, pour la mise en évidence) et mots de leur
 * description, rubrique par rubrique. Seules les rubriques de [sections] (celles du profil ouvert) sont proposées.
 */
internal fun settingsIndex(sections: List<SettingsSection>): List<SettingEntry> =
    (playbackEntries() + languageEntries() + sourcesEntries() + otherEntries()).filter { it.section in sections }

private fun e(section: SettingsSection, label: String, description: String = "", more: Boolean = false) = SettingEntry(section, label, description, more)

private fun playbackEntries() = listOf(
    e(Playback, tx("Passer l’intro", "Skip intro"), tx("générique d’ouverture", "opening credits")),
    e(Playback, tx("Passer le récapitulatif", "Skip recap"), tx("précédemment", "previously on")),
    e(Playback, tx("Enchaîner l’épisode suivant", "Play the next episode"), tx("générique de fin", "end credits autoplay")),
    e(Playback, tx("Rappel tard le soir", "Late-night reminder"), tx("soir épisode suivant", "night next episode")),
    e(Playback, tx("Quand j’appuie sur Lire", "When I press Play"), tx("meilleure source liste des sources", "best source list of sources")),
    e(Playback, tx("Qualité", "Quality"), tx("économie équilibrée meilleure", "saver balanced best")),
    e(Playback, tx("Lancer automatiquement après la bande-annonce", "Play automatically after the trailer"), tx("fiche", "title page"), more = true),
    e(Playback, tx("Bandes-annonces en fond", "Background trailers"), tx("aperçus vidéo affiche", "video previews poster"), more = true),
    e(Playback, tx("Passer les épisodes filler (anime)", "Skip filler episodes (anime)"), tx("récap", "recap"), more = true),
    e(Playback, tx("Masquer les spoilers", "Hide spoilers"), tx("flouter résumé", "blur summary"), more = true),
    e(Playback, tx("Résolution maximale", "Maximum resolution"), tx("plafond 4K 1080p données", "cap 4K 1080p data"), more = true),
    e(Playback, tx("Débit de ma connexion", "My connection speed"), tx("bande passante Mb/s", "bandwidth Mb/s"), more = true),
    e(Playback, tx("Taille de la mémoire tampon", "Buffer size"), tx("saccades cache", "stutters cache"), more = true),
)

private fun languageEntries() = listOf(
    e(Languages, tx("Langue audio principale", "Main audio language"), tx("piste doublage VF", "track dub")),
    e(Languages, tx("Langue audio secondaire", "Second audio language"), tx("version originale VO", "original version")),
    e(Languages, tx("Sous-titres hors langue principale", "Subtitles for other languages"), tx("activer sous-titres", "turn on subtitles")),
    e(Languages, tx("Langue des sous-titres", "Subtitle language"), tx("sous-titres externes", "external subtitles")),
    e(Languages, Strings.current.interfaceLanguage, tx("menus textes anglais français", "menus texts english french")),
    e(Languages, tx("Pays", "Country"), tx("région classification sorties", "region rating releases")),
    e(Languages, tx("Toujours dans ma langue", "Always in my language"), tx("règles de langue doublée VOSTFR genre", "language rules dubbed genre"), more = true),
    e(Languages, tx("Règles conditionnelles avancées", "Advanced conditional rules"), tx("anime japon films séries US VOSTFR VF", "anime japan movies series US sub dub"), more = true),
    e(Languages, tx("Mode apprentissage", "Learning mode"), tx("apprendre une langue karaoké", "learn a language karaoke"), more = true),
    e(Languages, tx("Langue apprise", "Language learnt"), tx("apprendre", "learn"), more = true),
    e(Languages, tx("Langue", "Language"), tx("bandes-annonces synopsis", "trailers synopses"), more = true),
    e(Languages, tx("Titres originaux", "Original titles"), tx("logo version originale", "logo original version"), more = true),
)

private fun sourcesEntries() = listOf(
    e(Sources, tx("Ajouter une source", "Add a source"), tx("extension stremio addon manifest torrentio comet mediafusion", "stremio addon manifest torrentio comet mediafusion")),
    e(Sources, tx("Débrideurs", "Debrid services"), tx("alldebrid real-debrid torbox premiumize clé api", "alldebrid real-debrid torbox premiumize api key")),
    e(Sources, tx("Serveurs de médias", "Media servers"), tx("plex jellyfin emby médiathèque nas", "plex jellyfin emby media library nas")),
    e(Sources, tx("Vérifier les sources", "Check sources"), tx("tester état diagnostic", "test status diagnostics")),
    e(Sources, tx("Seulement ce que je possède", "Only what I own"), tx("médiathèque", "media library")),
    e(Sources, tx("TV et chaînes", "TV and channels"), tx("iptv m3u xtream freebox hdhomerun fritzbox", "iptv m3u xtream freebox hdhomerun fritzbox")),
)

private fun otherEntries() = listOf(
    e(Appearance, tx("Ambiance", "Ambiance"), tx("thème palette fond clair sombre", "theme palette background light dark")),
    e(Appearance, tx("Couleur d’accent", "Accent colour"), tx("personnalisé code couleur", "custom colour code")),
    e(Appearance, tx("Mes ambiances", "My themes"), tx("créer importer exporter lstheme", "create import export lstheme")),
    e(Home, tx("Seulement ce que je possède", "Only what I own"), tx("médiathèque accueil plex jellyfin", "media library home plex jellyfin")),
    e(Home, tx("Genres à ne jamais proposer", "Genres never to suggest"), tx("accueil exclure", "home exclude")),
    e(Home, tx("Titres masqués", "Hidden titles"), tx("ne plus proposer réafficher accueil", "hide unhide home")),
    e(Family, tx("Code parental", "Parental code"), tx("PIN enfant", "PIN kids")),
    e(Family, tx("Nudité", "Nudity"), tx("scènes sensibles flouter", "sensitive scenes blur")),
    e(Family, tx("Scènes suggestives", "Suggestive scenes"), tx("scènes sensibles flouter", "sensitive scenes blur")),
    e(Family, tx("Sang et blessures", "Blood and injuries"), tx("scènes sensibles gore", "sensitive scenes gore")),
    e(Family, tx("Monstres", "Monsters"), tx("scènes sensibles", "sensitive scenes")),
    e(Family, tx("Masquage", "Masking"), tx("flouter cacher", "blur hide")),
    e(Device, tx("Mode économie", "Saver mode"), tx("animations flous performances", "animations blur performance")),
    e(Device, tx("Taille de l’interface", "Interface size"), tx("TV grande petite", "TV large small")),
    e(Device, tx("Interface TV", "TV interface"), tx("télécommande flèches clavier", "remote arrows keyboard")),
    e(Device, tx("Moteur de lecture", "Playback engine"), tx("mpv vlc libvlc lecteur", "mpv vlc libvlc player")),
    e(Device, tx("Stockage", "Storage"), tx("téléchargements hors ligne espace", "downloads offline space")),
    e(Device, tx("Bibliothèque", "Library"), tx("données de cet appareil", "data on this device")),
    e(Device, tx("Vider le cache", "Clear the cache"), tx("données catalogue", "data catalogue")),
    e(Device, tx("Version", "Version"), tx("à propos", "about")),
    e(Account, tx("Connecté en tant que", "Signed in as"), tx("compte identifiant", "account username")),
    e(Account, tx("Profil actif", "Active profile"), tx("changer de profil", "switch profile")),
    e(Account, tx("Session", "Session"), tx("se déconnecter", "sign out")),
    e(Account, tx("Supprimer le compte", "Delete the account"), tx("effacer données", "erase data")),
    e(Account, tx("Profils", "Profiles"), tx("ajouter modifier avatar enfant", "add edit avatar kid")),
    e(Account, "Trakt", tx("synchronisation historique", "sync history")),
    e(Account, "Simkl", tx("synchronisation historique", "sync history")),
    e(Account, tx("Foyer", "Household"), tx("invitation lien proche", "invite link")),
    e(Account, tx("Billets de parrainage", "Referral tickets"), tx("inviter parrainage filleul", "invite guest")),
    e(Account, tx("Assistant de migration", "Migration assistant"), tx("importer stremio plex simkl nuvio", "import stremio plex simkl nuvio")),
    e(Account, tx("Envoyer un feedback", "Send feedback"), tx("bug idée retour commentaire", "bug idea comment")),
    e(Account, tx("Nouveautés et fonctionnalités", "What’s new & features"), tx("badges découvrir fonctions", "badges discover features")),
    e(Account, tx("Studio d’avatar", "Avatar studio"), tx("dicebear héros personnaliser graine", "dicebear heroes customize seed")),
)
