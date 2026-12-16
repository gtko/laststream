package app.laststream.core.i18n

/**
 * Libellés de « Ce soir ? » (Choisir pour moi, swipe, duel) et des Scènes cultes, repris des catalogues de l'app web (clé
 * française, traduction de locales/en.json). Voir aussi [ExploreText] et [InsightsText].
 */
class DiscoveryText private constructor(val en: Boolean) {
    private fun t(fr: String, en: String) = if (this.en) en else fr

    // Navigation
    val tonight get() = t("Ce soir ?", "Tonight?")
    val scenes get() = t("Scènes cultes", "Iconic scenes")
    val discover get() = t("Découvrir", "Discover")
    val collections get() = t("Collections", "Collections")
    val stats get() = t("Statistiques", "Statistics")
    val calendar get() = t("Calendrier", "Calendar")
    val services get() = t("Services de streaming", "Streaming services")
    val taste get() = t("Carte du goût", "Taste map")

    // Choisir pour moi
    val pickTitle get() = t("Qu’est-ce qu’on regarde ?", "What should we watch?")
    val yourMood get() = t("Ton humeur", "Your mood")
    val format get() = t("Format", "Format")
    val films get() = t("Films", "Movies")
    val seriesLabel get() = t("Séries", "Shows")
    val byTime get() = t("Selon l’heure", "Based on the time")
    val surprise get() = t("Surprends-moi", "Surprise me")
    val otherWays get() = t("Ou choisis autrement", "Or choose another way")
    val swipeTitle get() = t("Garder ou passer", "Keep or skip")
    val swipeDesc get() = t("Une carte à la fois, avec la bande-annonce. Ce que tu gardes, tu le départages ensuite.", "One card at a time, with the trailer. What you keep, you settle afterwards.")
    val groupTitle get() = t("À plusieurs", "Together")
    val groupDesc get() = t("Chacun swipe sur son téléphone. C’est un match quand tout le monde garde le même titre.", "Everyone swipes on their phone. It’s a match when everyone keeps the same title.")
    val duelTitle get() = t("Le duel", "The duel")
    val duelDesc get() = t("Deux titres côte à côte, tu choisis. En 5 tours, on trouve le bon.", "Two titles side by side, you choose. In 5 rounds, we find the right one.")
    fun proposal(n: Int, ai: Boolean) = if (ai) t("Choisi pour toi par l’IA · n° $n", "Picked for you by AI · #$n") else t("Proposition n° $n", "Suggestion #$n")
    val playNow get() = t("Lire maintenant", "Play now")
    val another get() = t("Un autre", "Another")
    val fiche get() = t("Fiche", "Details")
    val nextDraws get() = t("Tirages suivants", "Next picks")
    val nothingForMood get() = t("Rien trouvé pour cette humeur. Essaie une autre durée ou « Surprends-moi ».", "Nothing found for this mood. Try another length or “Surprise me”.")
    fun perEpisode(d: String) = t("$d par épisode", "$d per episode")
    fun endsAround(time: String) = t("fini vers $time", "ends around $time")
    fun noteUnder2h(time: String) = t("Il est $time : un film de moins de 2 h, pour finir avant minuit.", "It’s $time: a movie under 2 h, to finish before midnight.")
    fun noteUnder90(time: String) = t("Il est $time : un film d’1 h 30 au plus, pour finir avant minuit.", "It’s $time: a movie of 1 h 30 at most, to finish before midnight.")
    fun noteShort(time: String) = t("Il est $time : un film court, pour ne pas finir trop tard.", "It’s $time: a short movie, so you don’t finish too late.")
    fun liveBy(name: String?) = if (name == null) t("Tu as lancé une séance à plusieurs", "You started a group session") else t("$name a lancé une séance à plusieurs", "$name started a group session")
    fun participants(n: Int) = if (n > 1) t("$n participants", "$n participants") else t("$n participant", "$n participant")
    val join get() = t("Rejoindre", "Join")
    val resumeSession get() = t("Reprendre", "Resume")
    fun moodLabel(id: String) = when (id) {
        "leger" -> t("Léger", "Light")
        "frissons" -> t("Frissons", "Thrills")
        "pleurer" -> t("Je veux pleurer", "I want to cry")
        "famille" -> t("En famille", "Family")
        "adrenaline" -> t("Adrénaline", "Adrenaline")
        "evasion" -> t("Évasion", "Escape")
        else -> t("Énigme", "Mystery")
    }
    fun lengthLabel(id: String, series: Boolean) = when (id) {
        "court" -> if (series) t("Épisodes courts", "Short episodes") else t("Moins d’1 h 30", "Under 1 h 30")
        "moyen" -> if (series) t("Moins d’1 h par épisode", "Under 1 h per episode") else t("Moins de 2 h", "Under 2 h")
        else -> if (series) t("Épisodes longs", "Long episodes") else t("Une grande soirée", "A long evening")
    }

    // Swipe et duel
    val keep get() = t("Garder", "Keep")
    val skip get() = t("Passer", "Skip")
    val preparingDeck get() = t("On prépare ta pile…", "Preparing your deck…")
    val deckFailed get() = t("La pile n’a pas pu être préparée.", "The deck couldn’t be prepared.")
    val wholeDeck get() = t("Tu as vu toute la pile", "You’ve seen the whole deck")
    val nothingKept get() = t("Rien ne t’a plu ?", "Nothing caught your eye?")
    val changeHint get() = t("Change d’humeur ou de durée, une autre pile t’attend.", "Change mood or length, another deck is waiting.")
    val changeSelection get() = t("Changer de sélection", "Change selection")
    val newDeck get() = t("Nouvelle pile", "New deck")
    fun kept(n: Int) = t("Gardés ($n)", "Kept ($n)")
    val settle get() = t("Les départager", "Settle it")
    val settleHint get() = t("Départage-les en duel : deux à la fois, jusqu’au bon.", "Settle them in a duel: two at a time, until the right one.")
    val onlyOne get() = t("Il n’en reste qu’un : c’est lui.", "Only one left: this is it.")
    fun progress(n: Int, total: Int) = t("$n sur $total", "$n of $total")
    val swipeKeys get() = t("◀ Passer · OK : la fiche · Garder ▶", "◀ Skip · OK: details · Keep ▶")
    val itsAMatch get() = t("C’est un match !", "It’s a match!")
    val yourMatches get() = t("Vos matchs", "Your matches")
    val matchesHint get() = t("Les matchs arrivent au fur et à mesure que les autres swipent.", "Matches arrive as the others swipe.")
    val groupHint get() = t("Sur les autres téléphones du foyer, ouvre Explorer puis Choisir pour moi : la séance apparaît, il suffit de la rejoindre.", "On the other phones in the household, open Explore then Choose for me: the session appears, just join it.")
    val endSession get() = t("Terminer la séance", "End session")
    val sessionOver get() = t("La séance est terminée", "The session is over")
    val voteFailed get() = t("Ton choix n’a pas pu être envoyé.", "Your choice couldn’t be sent.")
    val preparingDuel get() = t("On prépare le duel…", "Preparing the duel…")
    val notEnoughDuel get() = t("Pas assez de titres pour un duel avec cette sélection.", "Not enough titles for a duel with this selection.")
    fun round(n: Int, total: Int) = t("Tour $n sur $total", "Round $n of $total")
    val whichOne get() = t("Lequel te tente le plus ce soir ?", "Which one tempts you most tonight?")
    val duelKeys get() = t("◀ ▶ pour hésiter, OK pour choisir", "◀ ▶ to hesitate, OK to choose")
    val yourPick get() = t("Ton choix ce soir", "Your pick tonight")
    fun guided(genres: String) = t("Ce qui a guidé ton choix : $genres", "What guided your choice: $genres")
    val sameVein get() = t("Dans la même veine", "Along the same lines")
    val replay get() = t("Rejouer", "Play again")
    val openFiche get() = t("Ouvrir la fiche", "Open details")

    // Scènes cultes
    val scenesOfDay get() = t("Les 10 scènes du jour", "Today’s 10 scenes")
    val scenesLead get() = t("Des répliques que tout le monde connaît, à revoir en un instant depuis tes sources.", "Lines everyone knows, to watch again in a moment from your sources.")
    val playScene get() = t("Lire la scène", "Play the scene")
    val watchFilm get() = t("Voir le film", "Watch the movie")
    val locating get() = t("On cherche le moment de la réplique…", "Finding the moment of the line…")
    val notLocated get() = t("Moment introuvable : le film démarre au début.", "Moment not found: the movie starts from the beginning.")
    val sceneUnavailable get() = t("Cette scène n’a pas pu être chargée.", "This scene couldn’t be loaded.")
    fun sceneMood(id: String) = when (id) {
        "rire" -> t("Pour rire", "For laughs")
        "frissons" -> t("Frissons", "Thrills")
        "epique" -> t("Épique", "Epic")
        "emotion" -> t("Émotion", "Emotion")
        else -> t("Action", "Action")
    }

    companion object {
        val current: DiscoveryText get() = of(Strings.current)
        fun of(s: UiStrings): DiscoveryText = DiscoveryText(s.code == "en")
    }
}
