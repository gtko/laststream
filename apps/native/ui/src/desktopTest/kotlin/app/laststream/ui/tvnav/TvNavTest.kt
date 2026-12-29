package app.laststream.ui.tvnav

import androidx.compose.ui.input.key.Key
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.player.PlayerState
import app.laststream.ui.screens.FakePlayerEngine
import kotlinx.coroutines.runBlocking
import app.laststream.ui.nav.LibraryTab
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.CaptureGraph
import kotlin.test.Test

/** Écrans principaux parcourus à la télécommande (voir [TvWalker]). */
class TvNavMainTest {
    @Test fun connexion() = tvWalk("connexion", initial = CaptureGraph.Initial.SignedOut)
    @Test fun profils() = tvWalk("profils", initial = CaptureGraph.Initial.Picker)
    @Test fun accueil() = tvWalk("accueil")
    @Test fun films() = tvWalk("films", Route.Movies)
    @Test fun series() = tvWalk("series", Route.Series)
}

class TvNavDetailTest {
    @Test fun ficheFilm() = tvWalk("fiche-film", Route.Detail(MediaType.Movie, "1003"))
    @Test fun ficheSerie() = tvWalk("fiche-serie", Route.Detail(MediaType.Series, "2001"))
    @Test fun clavierRecherche() = tvWalk("recherche-clavier", Route.Search, columnRight = 500f)
    @Test fun resultatsRecherche() = tvWalk("recherche-resultats", Route.Search, left = 500f) { press(Key.DirectionRight, 6) }
}

class TvNavLibraryTest {
    @Test fun aRegarder() = tvWalk("a-regarder", Route.Library(LibraryTab.WatchLater))
    @Test fun bibliotheque() = tvWalk("bibliotheque", Route.Library(LibraryTab.Library))
    @Test fun telechargements() = tvWalk("telechargements", Route.Downloads)
    @Test fun sources() = tvWalk("sources", Route.Sources)
    @Test fun documentaires() = tvWalk("documentaires", Route.Documentaires)
}

class TvNavSocialTest {
    @Test fun ensemble() = tvWalk("ensemble", Route.Ensemble)
    @Test fun amis() = tvWalk("amis", Route.Friends, columnRight = 900f)
    @Test fun amisVolet() = tvWalk("amis-volet", Route.Friends, left = 900f) { press(Key.DirectionRight, 6) }
    @Test fun forum() = tvWalk("forum", Route.Forum())
    @Test fun ficheAmi() = tvWalk("fiche-ami", Route.FriendProfile("f1"))
    @Test fun conversation() = tvWalk("conversation", Route.Conversation("f1", "Camille"))
}

class TvNavDiscoverTest {
    @Test fun ceSoir() = tvWalk("ce-soir", Route.Pick())
    @Test fun scenes() = tvWalk("scenes", Route.Scenes())
    @Test fun decouvrir() = tvWalk("decouvrir", Route.Discover)
    @Test fun collections() = tvWalk("collections", Route.Collections())
    @Test fun services() = tvWalk("services", Route.Services)
    @Test fun calendrier() = tvWalk("calendrier", Route.Calendar)
}

class TvNavExtrasTest {
    @Test fun tele() = tvWalk("tele", Route.Tv)
    @Test fun streaming() = tvWalk("streaming", Route.Streaming)
    @Test fun statistiques() = tvWalk("statistiques", Route.Stats)
    @Test fun gout() = tvWalk("gout", Route.Taste)
    @Test fun fonctions() = tvWalk("fonctions", Route.Features)
    @Test fun mots() = tvWalk("mots", Route.Words)
}

/** Réglages : le menu des rubriques, puis chaque page à droite. */
class TvNavSettingsTest {
    @Test fun menu() = tvWalk("reglages-menu", Route.Settings, columnRight = 420f)
    @Test fun lecture() = page("Lecture", 0)
    @Test fun langues() = page("Langues", 1)
    @Test fun apparence() = page("Apparence", 2)
    @Test fun accueil() = page("Accueil", 3)
    @Test fun famille() = page("Famille", 4)
    @Test fun sources() = page("Sources", 5)
    @Test fun appareil() = page("Cet appareil", 6)
    @Test fun compte() = page("Compte", 7)

    private fun page(name: String, downs: Int) = tvWalk("reglages-$name", Route.Settings, left = 430f) {
        press(Key.DirectionDown, downs)
        press(Key.DirectionRight)
    }
}

/** Lecteur : barre de commandes et chaque panneau. */
class TvNavPlayerTest {
    private fun player(name: String, request: PlayRequest) {
        val graph = DemoGraph(simulate = false)
        runBlocking {
            graph.auth.signIn("", "")
            graph.auth.selectProfile("p1")
        }
        tvWalk(
            name, Route.Player(request), graph = graph,
            engine = { FakePlayerEngine(PlayerState(tracks = FakePlayerEngine.TRACKS, positionSec = 600.0)) },
            steps = { walkPlayer() },
        )
    }

    @Test fun film() = player("lecteur-film", PlayRequest(TitleSummary("45745", MediaType.Movie, "Sintel", 2010)))
    @Test fun serie() = player("lecteur-serie", PlayRequest(TitleSummary("demo-s1", MediaType.Series, "Spring Tales", 2019), season = 1, episode = 1))
}
