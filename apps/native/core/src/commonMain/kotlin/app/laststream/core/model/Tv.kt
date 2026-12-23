package app.laststream.core.model

import kotlinx.serialization.Serializable

// Espace TV (apps/web/src/ui/tvHub.ts, data/showsApi.ts) : chaînes gratuites (TNT, Pluto TV, Samsung TV Plus et autres
// FAST du catalogue du serveur), guide des programmes, soirée, émissions et replay gratuit.

/**
 * Flux d'une chaîne, adresse prête à lire par le lecteur : le relais HLS signé du serveur quand la chaîne en donne une
 * signature (`lt/tv/hls?u=…&s=…`), sinon le flux lui-même, comme le lecteur externe du web (ui/player.ts `tryStream`).
 */
@Serializable
data class TvStream(val url: String)

/** Chaîne du catalogue (`lt/tv/channels`). [num] : numéro officiel (TNT), posé par le classement ; null sinon. */
@Serializable
data class TvChannel(
    val id: String,
    val name: String,
    val logo: String? = null,
    val num: Int? = null,
    /** Source du catalogue : `freetv`, `iptvorg`, `samsung`, `pluto`… */
    val source: String = "",
    /** Chaîne FAST (Pluto TV, Samsung TV Plus…). */
    val fast: Boolean = false,
    val category: String = "",
    /** Flux dans l'ordre d'essai (flux principal puis alternatives). */
    val streams: List<TvStream> = emptyList(),
    /** Identifiant demandé au guide (`lt/tv/epg`). */
    val epgId: String = id,
    /** Flux jugé instable par le serveur : classé en dernier. */
    val unreliable: Boolean = false,
    /** Code pays ISO-2 éventuel (`FR`, `BE`…). */
    val country: String = "",
    /** Codes de langue éventuels (`fra`, `eng`…). */
    val languages: List<String> = emptyList(),
)

/** Programme du guide (`lt/tv/epg`) ; [start] et [stop] en secondes depuis l'époque. */
@Serializable
data class EpgProgram(
    val channelId: String,
    val start: Long,
    val stop: Long,
    val title: String,
    val desc: String = "",
    val icon: String? = null,
    val category: String = "",
)

/** Guide des chaînes principales : chaînes numérotées et leurs programmes des prochaines 40 heures. */
data class TvGuide(val channels: List<TvChannel>, val programs: List<EpgProgram>)

/** Ce qui passe en ce moment sur une chaîne, et la suite. */
data class NowOnChannel(val channel: TvChannel, val current: EpgProgram, val next: EpgProgram?)

/** Un programme et sa chaîne (soirée, diffusions d'une émission). */
data class TvAiring(val channel: TvChannel, val program: EpgProgram)

/** Service gratuit où revoir une émission (fournisseurs « gratuit » ou « avec publicité » de TMDB). */
data class ReplayOffer(val name: String, val logoUrl: String? = null)

/** Soirée d'un jour : [late] après 23 h (c'est alors celle du lendemain), [date] AAAA-MM-JJ. */
data class TvEvening(val late: Boolean, val date: String)

/**
 * Émission du moment (TMDB, programmes d'actualités, téléréalité, talk-shows, documentaires du pays) : fiche `#/tv/{id}`
 * ([id] TMDB), diffusions trouvées au guide, replay gratuit.
 */
data class TvShow(
    val id: String,
    val name: String,
    val posterUrl: String? = null,
    val backdropUrl: String? = null,
    val overview: String = "",
    val popularity: Double = 0.0,
    val airings: List<TvAiring> = emptyList(),
    val replay: ReplayOffer? = null,
    /** Identifiants de genre TMDB (`genre_ids`), utilisés par les onglets de la page Replay. */
    val genreIds: List<Int> = emptyList(),
)
