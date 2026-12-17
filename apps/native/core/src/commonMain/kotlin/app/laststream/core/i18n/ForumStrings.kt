package app.laststream.core.i18n

/**
 * Libellés du forum communautaire, du mur d'amis, de la bibliothèque ami et de la synchro watch party.
 * Français par défaut, anglais si `Strings.current` est en anglais.
 */
class ForumStrings private constructor(private val en: Boolean) {
    private fun t(fr: String, en: String) = if (this.en) en else fr

    // Forum communautaire
    val forum get() = t("Forum", "Forum")
    val community get() = t("Communauté", "Community")
    val forumSub get() = t("Entraide, idées, cinéma et watch parties : l’espace des membres.", "Help, ideas, cinema and watch parties: the members’ space.")
    val categories get() = t("Catégories", "Categories")
    val recentTopics get() = t("Dernières discussions", "Latest discussions")
    val newTopic get() = t("Nouveau sujet", "New topic")
    val searchForum get() = t("Rechercher un sujet, un message…", "Search topics, posts…")
    val searchResults get() = t("Résultats", "Results")
    val noTopics get() = t("Aucun sujet pour l’instant. Lance la discussion !", "No topics yet. Start the discussion!")
    val topicTitlePlaceholder get() = t("Un titre clair et précis (3 à 120 caractères)", "A clear title (3 to 120 characters)")
    val topicBodyPlaceholder get() = t("Ton message (**gras**, > citation, ||spoiler||, [lien](https://…))", "Your message (**bold**, > quote, ||spoiler||, [link](https://…))")
    val replyPlaceholder get() = t("Écrire une réponse…", "Write a reply…")
    val publish get() = t("Publier", "Publish")
    val reply get() = t("Répondre", "Reply")
    val preview get() = t("Aperçu", "Preview")
    val write get() = t("Écrire", "Write")
    val pinned get() = t("Épinglé", "Pinned")
    val locked get() = t("Verrouillé", "Locked")
    val repliesCount get() = t("{n} réponses", "{n} replies")
    val oneReply get() = t("1 réponse", "1 reply")
    val topicsCount get() = t("{n} sujets", "{n} topics")
    val postsCount get() = t("{n} messages", "{n} posts")
    val membersCount get() = t("{n} membres", "{n} members")
    val spoilerHidden get() = t("Spoiler masqué · toucher pour révéler", "Hidden spoiler · tap to reveal")
    val spoilerRevealed get() = t("Spoiler · toucher pour masquer", "Spoiler · tap to hide")
    val invalidTopic get() = t("Vérifie le titre (3 caractères min.) et le message.", "Check the title (min. 3 chars) and message.")
    val teamBadge get() = t("Équipe", "Team")
    val modBadge get() = t("Modération", "Mod")
    val categoryLabel get() = t("Catégorie", "Category")
    val forumUnavailable get() = t("Forum indisponible pour le moment.", "Forum unavailable right now.")

    // Mur d'amis & Rail social en direct
    val friendsWall get() = t("Mur d’amis", "Friends wall")
    val liveFeed get() = t("Activité en direct", "Live activity")
    val liveBadge get() = t("En direct", "Live")
    val viewDetail get() = t("Voir la fiche", "View details")
    val joinFriend get() = t("Rejoindre {name}", "Join {name}")
    val onThisAccount get() = t("Sur ce compte", "On this account")
    val onlineOfTotal get() = t("{on} en ligne sur {all}", "{on} online out of {all}")
    val noneOnline get() = t("{all} amis, personne en ligne pour le moment", "{all} friends, nobody online right now")
    val available get() = t("Disponible", "Available")

    // Profil ami enrichi : Bibliothèque, Notes, Compatibilité
    val tabActivity get() = t("Activité", "Activity")
    val tabLibrary get() = t("Bibliothèque", "Library")
    val tabNotes get() = t("Notes & avis", "Notes & reviews")
    val tabCompatibility get() = t("Compatibilité", "Compatibility")
    val subMyList get() = t("Ma liste", "My list")
    val subWatched get() = t("Vus", "Watched")
    val subFavorites get() = t("Coups de cœur", "Favorites")
    val filterAll get() = t("Tout", "All")
    val filterMovies get() = t("Films", "Movies")
    val filterSeries get() = t("Séries", "Series")
    val modeCommon get() = t("En commun", "In common")
    val modeUnseen get() = t("Pas encore vus", "Unseen by me")
    val sortRecent get() = t("Récents", "Recent")
    val sortAz get() = t("A → Z", "A → Z")
    val sortZa get() = t("Z → A", "Z → A")
    val searchLibrary get() = t("Rechercher dans sa bibliothèque…", "Search their library…")
    val addToMyList get() = t("Ajouter à ma liste", "Add to my list")
    val inMyList get() = t("Dans ma liste", "In my list")
    val commonBadge get() = t("En commun", "In common")
    val alreadySeenBadge get() = t("Déjà vu", "Seen")
    val emptyLibrary get() = t("Aucun titre partagé dans cette section.", "No shared titles in this section.")
    val spoilerNote get() = t("Note masquée (Anti-spoiler) · toucher pour voir", "Hidden note (Anti-spoiler) · tap to view")
    val tasteMatch get() = t("Compatibilité de goûts", "Taste compatibility")
    val tasteMatchScore get() = t("{pct} % de goûts en commun", "{pct}% taste match")
    val titlesToDiscover get() = t("À découvrir chez {name}", "To discover from {name}")
    val openAtPos get() = t("Ouvrir à {pos}", "Open at {pos}")

    // Watch Party enrichi (sélecteur de titre, synchro/latence, chat overlay)
    val changeTitle get() = t("Changer de titre", "Change title")
    val quickInvite get() = t("Inviter en 1 clic", "1-click invite")
    val invited get() = t("Invité ✓", "Invited ✓")
    val synced get() = t("Synchronisé", "Synced")
    val syncDrift get() = t("Écart {ms} ms", "Drift {ms} ms")
    val syncBuffering get() = t("En tampon", "Buffering")
    val inRoomCount get() = t("{n} en salle", "{n} in room")
    val latencyMs get() = t("{ms} ms", "{ms} ms")

    companion object {
        private val FR = ForumStrings(false)
        private val EN = ForumStrings(true)
        fun forCode(code: String?): ForumStrings = if (code?.lowercase()?.startsWith("en") == true) EN else FR
        val current: ForumStrings get() = forCode(Strings.current.code)
    }
}
