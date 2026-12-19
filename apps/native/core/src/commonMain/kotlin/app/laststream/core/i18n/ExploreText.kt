package app.laststream.core.i18n

/** Libellés de Découvrir, Collections, personnalités et services de streaming (catalogues de l'app web). */
class ExploreText private constructor(val en: Boolean) {
    private fun t(fr: String, en: String) = if (this.en) en else fr

    // Découvrir
    val discoverEyebrow get() = t("Sélections et filtres", "Selections and filters")
    val noIdea get() = t("Pas d’idée ? Choisir pour moi", "No idea? Choose for me")
    val selections get() = t("Sélections", "Selections")
    val freeExplore get() = t("Explorer à ta façon", "Explore your way")
    val genre get() = t("Genre", "Genre")
    val decade get() = t("Décennie", "Decade")
    val country get() = t("Pays d’origine", "Country of origin")
    val minRating get() = t("Note minimale", "Minimum rating")
    val service get() = t("Service de streaming", "Streaming service")
    val sortBy get() = t("Trier par", "Sort by")
    val all get() = t("Tous", "All")
    val allF get() = t("Toutes", "All")
    fun titlesCount(n: Int, more: Boolean) = if (more) t("$n titres et plus", "$n+ titles") else if (n > 1) t("$n titres", "$n titles") else t("$n titre", "$n title")
    fun sortLabel(key: String) = when (key) {
        "rating" -> t("Les mieux notés", "Top rated")
        "recent" -> t("Les plus récents", "Most recent")
        else -> t("Les plus populaires", "Most popular")
    }
    fun decadeLabel(key: String) = when (key) {
        "2020" -> t("2020 à aujourd’hui", "2020 to today")
        "before" -> t("Avant 1970", "Before 1970")
        else -> t("Années $key", "${key}s")
    }
    fun ratingLabel(n: Int) = t("$n et plus", "$n and up")
    fun countryLabel(code: String) = when (code) {
        "FR" -> t("France", "France"); "US" -> t("États-Unis", "United States"); "GB" -> t("Royaume-Uni", "United Kingdom")
        "CA" -> t("Canada", "Canada"); "DE" -> t("Allemagne", "Germany"); "ES" -> t("Espagne", "Spain"); "IT" -> t("Italie", "Italy")
        "JP" -> t("Japon", "Japan"); "KR" -> t("Corée du Sud", "South Korea"); "CN" -> t("Chine", "China"); "IN" -> t("Inde", "India")
        "SE" -> t("Suède", "Sweden"); "MX" -> t("Mexique", "Mexico"); else -> t("Brésil", "Brazil")
    }
    fun genreLabel(key: String) = when (key) {
        "action" -> t("Action", "Action"); "adventure" -> t("Aventure", "Adventure"); "animation" -> t("Animation", "Animation")
        "comedy" -> t("Comédie", "Comedy"); "crime" -> t("Crime", "Crime"); "documentary" -> t("Documentaire", "Documentary")
        "drama" -> t("Drame", "Drama"); "family" -> t("Famille", "Family"); "fantasy" -> t("Fantastique", "Fantasy")
        "war" -> t("Guerre", "War"); "history" -> t("Histoire", "History"); "horror" -> t("Horreur", "Horror")
        "music" -> t("Musique", "Music"); "mystery" -> t("Mystère", "Mystery"); "romance" -> t("Romance", "Romance")
        "scifi" -> t("Science-fiction", "Science fiction"); "thriller" -> t("Thriller", "Thriller"); else -> t("Western", "Western")
    }

    // Collections
    val allCollections get() = t("Toutes les collections", "All collections")
    val searchCollections get() = t("Chercher une collection", "Search a collection")
    val collectionsCredit get() = t("Collections inspirées de Focale (MIT) et Kaptain", "Collections inspired by Focale (MIT) and Kaptain")
    val noCollection get() = t("Aucune collection ne correspond.", "No collection matches.")
    val folderEmpty get() = t("Aucun titre dans cette collection pour le moment.", "No titles in this collection for now.")
    val loadMore get() = t("Afficher plus", "Show more")

    // Personnalité
    val readMore get() = t("Lire la suite", "Read more")
    val inShort get() = t("En deux mots", "In short")
    val mostPopular get() = t("Les plus populaires", "Most popular")
    val mostRecent get() = t("Les plus récents", "Most recent")
    val bestRated get() = t("Les mieux notés", "Top rated")
    val directing get() = t("Réalisation", "Directing")
    val yearsActive get() = t("années d’activité", "years active")
    val avgRating get() = t("note moyenne des plus connus", "average rating of the best known")
    val personFailed get() = t("Cette fiche personne n’a pas pu être chargée.", "This person page couldn’t be loaded.")
    val follow get() = t("Suivre", "Follow")
    val unfollow get() = t("Ne plus suivre", "Unfollow")
    val followFailed get() = t("Action impossible, réessaie.", "Could not do that, try again.")
    /** Métier d'une personnalité selon son département TMDB, accordé au genre ([gender] 1 : femme). */
    fun role(department: String?, gender: Int): String {
        val r = ROLES[department] ?: ACTING
        val i = if (gender == 1) 1 else 0
        return if (en) r[2 + i] else r[i]
    }

    fun born(date: String, age: Int?, female: Boolean) = t("Né${if (female) "e" else ""} le $date", "Born $date") + (age?.let { t(" ($it ans)", " (age $it)") } ?: "")
    fun bornDied(birth: String, death: String, age: Int?) = t("Né le $birth · mort le $death", "Born $birth · died $death") + (age?.let { t(" ($it ans)", " (age $it)") } ?: "")

    // Services
    val servicesLead get() = t("Nouveautés par service", "New on each service")
    /** « Disponibles en France » (`getRegion().where` du web). */
    fun availableIn(region: String) = when (region) {
        "CH" -> t("Disponibles en Suisse", "Available in Switzerland")
        "BE" -> t("Disponibles en Belgique", "Available in Belgium")
        "CA" -> t("Disponibles au Canada", "Available in Canada")
        "LU" -> t("Disponibles au Luxembourg", "Available in Luxembourg")
        else -> t("Disponibles en France", "Available in France")
    }
    fun availableOn(name: String) = t("Disponible sur $name", "Available on $name")
    val servicesDown get() = t("Les services de streaming n’ont pas pu être chargés.", "Streaming services could not be loaded.")
    fun serviceRow(key: String) = when (key) {
        "top" -> t("Top du moment", "Top right now")
        "new" -> t("Nouveautés", "New releases")
        "best" -> t("Les mieux notés", "Top rated")
        else -> genreLabel(key)
    }

    companion object {
        /** Masculin, féminin (français), puis anglais. */
        private val ACTING = listOf("Acteur", "Actrice", "Actor", "Actress")
        private val ROLES = mapOf(
            "Directing" to listOf("Réalisateur", "Réalisatrice", "Director", "Director"),
            "Writing" to listOf("Scénariste", "Scénariste", "Writer", "Writer"),
            "Production" to listOf("Producteur", "Productrice", "Producer", "Producer"),
            "Sound" to listOf("Compositeur", "Compositrice", "Composer", "Composer"),
            "Camera" to listOf("Chef opérateur", "Cheffe opératrice", "Cinematographer", "Cinematographer"),
            "Editing" to listOf("Monteur", "Monteuse", "Editor", "Editor"),
        )
        val current: ExploreText get() = of(Strings.current)
        fun of(s: UiStrings): ExploreText = ExploreText(s.code == "en")
    }
}
