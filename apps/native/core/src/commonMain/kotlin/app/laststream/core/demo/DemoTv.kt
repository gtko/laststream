package app.laststream.core.demo

import app.laststream.core.model.EpgProgram
import app.laststream.core.model.ReplayOffer
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvGuide
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvShowMatch
import app.laststream.core.model.TvStream
import app.laststream.core.repo.TvRepository
import kotlin.time.Clock
import kotlin.time.ExperimentalTime

@OptIn(ExperimentalTime::class)
private fun wallSeconds(): Long = Clock.System.now().epochSeconds

/**
 * Espace TV de démonstration : chaînes fictives (numérotées et FAST) qui diffusent des flux HLS de test publics, guide
 * généré autour de l'heure courante (programmes de 30 à 90 minutes), émissions reprises des titres de la démo.
 */
class DemoTvRepository(private val nowSec: () -> Long = ::wallSeconds) : TvRepository {
    private val bunny = TvStream("https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8")
    private val bipbop = TvStream("https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8")

    private val main = listOf(
        TvChannel("demo:un", "Démo Un", num = 1, category = "Généraliste", streams = listOf(bunny, bipbop), source = "freetv"),
        TvChannel("demo:deux", "Démo Deux", num = 2, category = "Généraliste", streams = listOf(bipbop), source = "freetv"),
        TvChannel("demo:cine", "Ciné Démo", num = 3, category = "Cinéma", streams = listOf(bunny), source = "freetv"),
        TvChannel("demo:docs", "Docs Démo", num = 5, category = "Documentaires", streams = listOf(bipbop), source = "freetv"),
    )
    private val fast = listOf(
        TvChannel("pluto:films", "Films libres", category = "Cinéma", fast = true, streams = listOf(bunny), source = "pluto"),
        TvChannel("samsung:nature", "Nature et animaux", category = "Documentaires", fast = true, streams = listOf(bipbop), source = "samsung"),
    )

    private val titles = listOf(
        "Big Buck Bunny" to "Film", "Sintel" to "Film", "Spring Tales" to "Série", "Le Journal" to "Information",
        "Tears of Steel" to "Film", "Elephants Dream" to "Divertissement", "Cosmos Laundromat" to "Film", "Magazine nature" to "Documentaire",
    )

    /** Programmes d'une chaîne : de 2 h avant à 40 h après l'heure pleine courante, durées de 30 à 90 minutes. */
    private fun programsOf(ch: TvChannel, index: Int, now: Long): List<EpgProgram> {
        val out = ArrayList<EpgProgram>()
        var t = now - now % 3600 - 2 * 3600
        var k = index
        while (t < now + 40 * 3600) {
            val (title, cat) = titles[k % titles.size]
            val len = (30 + (k * 37 + index * 11) % 61).toLong() * 60
            out += EpgProgram(ch.epgId, t, t + len, title, desc = "Programme de démonstration sur ${ch.name}.", category = cat)
            t += len
            k++
        }
        return out
    }

    override suspend fun guide(): TvGuide {
        val now = nowSec()
        return TvGuide(main, main.flatMapIndexed { i, ch -> programsOf(ch, i, now) })
    }

    override suspend fun channels(): List<TvChannel> = main + fast

    override suspend fun programs(epgIds: List<String>, fromSec: Long, toSec: Long): List<EpgProgram> {
        val now = nowSec()
        return (main + fast).withIndex().filter { it.value.epgId in epgIds }
            .flatMap { (i, ch) -> programsOf(ch, i, now) }
            .filter { it.stop > fromSec && it.start < toSec }
    }

    override suspend fun shows(): List<TvShow> {
        val guide = guide()
        val now = nowSec()
        val shows = listOf(
            TvShow("demo-s1", "Spring Tales", overview = "Série de démonstration.", popularity = 30.0),
            TvShow("10378", "Big Buck Bunny", overview = "Un lapin géant se venge de trois rongeurs.", popularity = 20.0),
            TvShow("45745", "Sintel", overview = "Une jeune femme part à la recherche de son dragon.", popularity = 10.0),
        ).map { it.copy(airings = TvShowMatch.airingsFor(it.name, guide, now)) }
        return TvShowMatch.sortShows(shows, now)
    }

    override suspend fun replay(shows: List<TvShow>): List<TvShow> =
        shows.take(2).map { it.copy(replay = ReplayOffer("Démo Replay")) }

}
