package app.laststream.ui.tvnav

import app.laststream.core.model.MediaType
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
    @Test fun recherche() = tvWalk("recherche", Route.Search)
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
    @Test fun amis() = tvWalk("amis", Route.Friends)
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

class TvNavSettingsTest {
    @Test fun reglages() = tvWalk("reglages", Route.Settings)
}
