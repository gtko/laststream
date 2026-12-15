package app.laststream.core.i18n

/** Libellés des Statistiques, de la Rétrospective, de la Carte du goût, du Calendrier et de l'accueil éditorialisé. */
class InsightsText private constructor(val en: Boolean) {
    private fun t(fr: String, en: String) = if (this.en) en else fr

    // Statistiques
    val statsLead get() = t("Ton profil en chiffres", "Your profile in numbers")
    val noHistory get() = t("Rien de regardé pour l’instant : tes statistiques apparaîtront ici.", "Nothing watched yet: your statistics will show up here.")
    val hoursWatched get() = t("heures regardées", "hours watched")
    val moviesSeen get() = t("films vus", "movies watched")
    val episodesSeen get() = t("épisodes vus", "episodes watched")
    val seriesDone get() = t("séries terminées", "shows completed")
    val dayStreak get() = t("jours d’affilée (record)", "days in a row (record)")
    val rhythm get() = t("Ton rythme sur 12 mois", "Your pace over 12 months")
    val favouriteGenres get() = t("Tes genres", "Your genres")
    val decades get() = t("Tes décennies", "Your decades")
    val people get() = t("Acteurs et réalisateurs", "Actors and directors")
    val weekdays get() = t("Tes jours", "Your days")
    val estimated get() = t("Durées estimées pour une partie des titres.", "Durations estimated for some titles.")
    fun retroReady(year: Int) = t("Ta rétrospective $year est prête", "Your $year recap is ready")
    val retroOpen get() = t("Revis ton année en images.", "Relive your year in pictures.")
    val tasteOpen get() = t("Tes genres, tes voisins de goût, de quoi sortir de ta bulle.", "Your genres, your neighbours, ways out of your bubble.")
    fun monthShort(m: Int) = (if (en) listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec") else listOf("jan", "fév", "mar", "avr", "mai", "juin", "juil", "août", "sep", "oct", "nov", "déc"))[m]
    fun monthLong(m: Int) = (if (en) listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December") else listOf("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"))[m]
    fun weekday(d: Int) = (if (en) listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday") else listOf("Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"))[d]
    fun daypart(d: Int) = (if (en) listOf("Morning", "Afternoon", "Evening", "Night") else listOf("Matin", "Après-midi", "Soirée", "Nuit"))[d]

    // Rétrospective
    fun retroTitle(year: Int, month: Int?) = if (month == null) t("Ton année $year", "Your $year") else t("Ton mois de ${monthLong(month - 1)}", "Your ${monthLong(month - 1)}")
    val retroEmpty get() = t("Pas encore assez de lectures pour raconter cette période.", "Not enough plays yet to tell this period.")
    fun hours(n: Int) = if (n > 1) t("$n heures", "$n hours") else t("$n heure", "$n hour")
    val retroTime get() = t("devant l’écran, sans compter les génériques.", "in front of the screen, credits not included.")
    val topMovies get() = t("Tes films", "Your movies")
    val topSeries get() = t("Tes séries", "Your shows")
    val bestMonth get() = t("Ton mois le plus chargé", "Your busiest month")
    fun binge(n: Int, name: String) = t("$n épisodes de $name en un jour", "$n episodes of $name in a day")
    val recordDay get() = t("Ta plus grosse journée", "Your biggest day")
    fun lateNight(clock: String) = t("Ta séance la plus tardive : $clock", "Your latest session: $clock")
    val yourPersona get() = t("Ton profil cinéphile", "Your viewer profile")
    val next get() = t("Suivant", "Next")
    val previous get() = t("Précédent", "Previous")
    val summary get() = t("Synthèse", "Summary")
    fun persona(id: String, genre: String?): Pair<String, String> = when (id) {
        "Night" -> t("🦉 Oiseau de nuit", "🦉 Night owl") to t("Tes meilleures séances commencent quand tout le monde dort.", "Your best sessions start when everyone’s asleep.")
        "Marathon" -> t("🏃 Pro du marathon", "🏃 Marathon pro") to t("Un seul épisode ? Ce n’est pas ton genre.", "Just one episode? Not your style.")
        "Series" -> t("📺 Accro aux séries", "📺 Series addict") to t("Les génériques de début n’ont plus de secret pour toi.", "Opening credits hold no secrets for you.")
        "Cinephile" -> t("🎬 Œil de cinéphile", "🎬 Film buff") to t("Un film, une ambiance : ton canapé est une salle obscure.", "A film, a mood: your couch is a movie theater.")
        "Nostalgic" -> t("📼 Cœur nostalgique", "📼 Nostalgic heart") to t("Les classiques ont trouvé en toi leur meilleur public.", "The classics found their best audience in you.")
        "Explorer" -> t("🧭 Esprit explorateur", "🧭 Explorer") to t("Aucun genre ne t’arrête : tu as tout essayé.", "No genre stops you: you’ve tried everything.")
        "Weekend" -> t("🛋️ Pilier du week-end", "🛋️ Weekend regular") to t("Samedi, dimanche : le canapé t’appartient.", "Saturday, Sunday: the couch is yours.")
        "Loyal" -> t("❤️ Fan de ${genre.orEmpty()}", "❤️ ${genre.orEmpty()} fan") to t("Quand on aime, on ne compte pas les heures.", "When you love it, you don’t count the hours.")
        else -> t("✨ Âme curieuse", "✨ Curious soul") to t("Un peu de tout, beaucoup de bons moments.", "A bit of everything, lots of good times.")
    }

    // Carte du goût
    val tasteLead get() = t("Ce que tes notes, tes titres vus et ta liste disent de toi.", "What your ratings, watched titles and list say about you.")
    val liked get() = t("Tu aimes", "You love")
    val avoided get() = t("Tu évites", "You avoid")
    val nearby get() = t("À explorer", "To explore")
    fun near(from: String) = t("voisin de $from", "next to $from")
    val tasteEmpty get() = t("Note quelques titres ou regarde-en un peu plus : ta carte se dessinera.", "Rate a few titles or watch a bit more: your map will take shape.")
    fun tasteBest(genre: String) = t("Les mieux notés en $genre", "Top rated in $genre")

    // Calendrier
    val calendarTitle get() = t("Calendrier", "Calendar")
    val calendarLead get() = t("Les prochains épisodes et sorties de tes suivis.", "Upcoming episodes and releases you follow.")
    val today get() = t("Aujourd’hui", "Today")
    val nothingThisDay get() = t("Rien ce jour-là.", "Nothing that day.")
    val calendarEmpty get() = t("Suis une série, un film ou une personne depuis sa fiche : ses sorties apparaîtront ici.", "Follow a show, a movie or a person from its page: its releases will show up here.")
    fun kind(k: String) = when (k) {
        "Episode" -> t("Série", "Show"); "Movie" -> t("Film", "Movie"); else -> t("Personne", "Person")
    }
    fun kinds(k: String) = when (k) {
        "Episode" -> t("Séries", "Shows"); "Movie" -> t("Films", "Movies"); else -> t("Personnes", "People")
    }
    fun release(k: String) = when (k) {
        "Cinema" -> t("Au cinéma", "In theaters"); "Streaming" -> t("En streaming", "Streaming")
        "Physical" -> t("En DVD / Blu-ray", "On DVD / Blu-ray"); else -> t("À la télévision", "On TV")
    }
    fun with(name: String) = t("Avec $name", "With $name")
    val weekdaysShort get() = if (en) listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun") else listOf("lun", "mar", "mer", "jeu", "ven", "sam", "dim")

    // Accueil éditorialisé
    val editorialKicker get() = t("La sélection de la semaine", "This week’s selection")
    val weekReleases get() = t("Sorties de la semaine", "This week’s releases")
    fun lane(k: String) = when (k) {
        "Cinema" -> t("Au cinéma", "In theaters"); "Digital" -> t("En numérique", "Digital"); else -> t("Nouvelle série", "New show")
    }
    val watchLater get() = t("À regarder plus tard", "Watch later")
    val scenesToday get() = t("Scènes cultes du jour", "Today’s iconic scenes")

    companion object {
        val current: InsightsText get() = of(Strings.current)
        fun of(s: UiStrings): InsightsText = InsightsText(s.code == "en")
    }
}
