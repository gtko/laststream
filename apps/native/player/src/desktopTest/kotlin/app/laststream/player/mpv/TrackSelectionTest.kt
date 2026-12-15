package app.laststream.player.mpv

import app.laststream.player.PlayerState
import app.laststream.player.Track
import app.laststream.player.TrackKind
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LanguagesTest {
    @Test
    fun clesCommunes() {
        assertEquals("fr", Languages.key("fre"))
        assertEquals("fr", Languages.key("FRA"))
        assertEquals("fr", Languages.key("fr-CA"))
        assertEquals("de", Languages.key("ger"))
        assertEquals("tlh", Languages.key("tlh"))
        assertNull(Languages.key(" "))
        assertTrue(Languages.same("fre", "fr"))
        assertFalse(Languages.same(null, null))
    }

    @Test
    fun expansionSansDoublon() {
        assertEquals(listOf("fr", "fre", "fra", "en", "eng"), Languages.expand(listOf("fr", "fra", "eng")))
    }
}

class TrackSelectionTest {
    // Forme réelle de `track-list` sérialisée par mpv 0.37 (champs superflus coupés).
    private val json = """
        [{"id":1,"type":"video","src-id":0,"image":false,"albumart":false,"default":true,"forced":false,"codec":"h264","external":false,"selected":true,"demux-w":1920,"demux-h":1080},
         {"id":1,"type":"audio","lang":"eng","title":"English 5.1","default":true,"forced":false,"codec":"eac3","external":false,"selected":true},
         {"id":2,"type":"audio","lang":"fre","title":"VFF","default":false,"forced":false,"codec":"ac3","external":false,"selected":false},
         {"id":1,"type":"sub","lang":"fre","title":"Forcés","default":false,"forced":true,"codec":"subrip","external":false,"selected":false},
         {"id":2,"type":"sub","lang":"fre","default":false,"forced":false,"codec":"subrip","external":false,"selected":false},
         {"id":3,"type":"sub","lang":"eng","default":true,"forced":false,"codec":"ass","external":true,"selected":false},
         {"id":2,"type":"video","image":true,"albumart":true,"codec":"mjpeg"}]
    """.trimIndent()

    private val tracks = TrackSelection.parseTrackList(json)

    @Test
    fun lectureDeLaListe() {
        assertEquals(6, tracks.size, "pochette écartée")
        val vff = tracks.single { it.kind == TrackKind.Audio && it.id == 2 }
        assertEquals(Track(2, TrackKind.Audio, "VFF", "fre", "ac3"), vff)
        assertTrue(tracks.single { it.kind == TrackKind.Subtitle && it.id == 3 }.external)
        assertTrue(tracks.single { it.kind == TrackKind.Subtitle && it.id == 1 }.forced)
        assertEquals(emptyList(), TrackSelection.parseTrackList("pas du json"))
        assertEquals(emptyList(), TrackSelection.parseTrackList(null))
    }

    @Test
    fun audioSelonLaLanguePreferee() {
        assertEquals(2, TrackSelection.chooseAudio(tracks, listOf("fr", "en")))
        assertEquals(1, TrackSelection.chooseAudio(tracks, listOf("ja", "en")))
        assertEquals(1, TrackSelection.chooseAudio(tracks, listOf("ja")), "piste default à défaut")
        assertEquals(1, TrackSelection.chooseAudio(tracks, emptyList()))
        assertNull(TrackSelection.chooseAudio(emptyList(), listOf("fr")))
    }

    @Test
    fun vfAvecSousTitresFrancaisPreferesNeGardeQueLesForces() {
        assertEquals(2 to 1, TrackSelection.choose(tracks, listOf("fr"), listOf("fr")))
    }

    @Test
    fun voAvecSousTitresFrancaisPrendLaPisteComplete() {
        assertEquals(1 to 2, TrackSelection.choose(tracks, listOf("en"), listOf("fr")))
    }

    @Test
    fun sansPreferenceDeSousTitresAucunSaufForcesDansLaLangueDeLAudio() {
        assertEquals(1 to null, TrackSelection.choose(tracks, listOf("en"), emptyList()))
        assertEquals(2 to 1, TrackSelection.choose(tracks, listOf("fr"), emptyList()))
    }

    @Test
    fun deuxiemeLangueDeSousTitres() {
        assertEquals(3, TrackSelection.chooseSubtitle(tracks, listOf("es", "en"), "fre"))
    }

    @Test
    fun langueDeSousTitresAbsenteNeDonneQueLesForces() {
        assertNull(TrackSelection.chooseSubtitle(tracks, listOf("es"), "eng"))
        assertEquals(1, TrackSelection.chooseSubtitle(tracks, listOf("es"), "fre"))
    }
}

class StateReducerTest {
    @Test
    fun proprietesSimples() {
        val reducer = StateReducer()
        var state = PlayerState()
        state = reducer.reduce(state, "time-pos", 12.5)
        state = reducer.reduce(state, "duration", 3600.0)
        state = reducer.reduce(state, "pause", false)
        state = reducer.reduce(state, "volume", 72.6)
        state = reducer.reduce(state, "mute", true)
        state = reducer.reduce(state, "speed", 1.5)
        state = reducer.reduce(state, "dwidth", 1920L)
        state = reducer.reduce(state, "dheight", 800L)
        state = reducer.reduce(state, "demuxer-cache-duration", 42.0)
        assertEquals(
            PlayerState(positionSec = 12.5, durationSec = 3600.0, paused = false, volume = 73, muted = true, speed = 1.5,
                videoWidth = 1920, videoHeight = 800, bufferedAheadSec = 42.0),
            state,
        )
    }

    @Test
    fun valeursIndisponibles() {
        val reducer = StateReducer()
        val state = PlayerState(positionSec = 3.0, durationSec = 10.0, volume = 50)
        assertEquals(0.0, reducer.reduce(state, "time-pos", null).positionSec)
        assertEquals(0.0, reducer.reduce(state, "duration", Double.NaN).durationSec)
        assertEquals(50, reducer.reduce(state, "volume", null).volume)
        assertEquals(state, reducer.reduce(state, "propriete-inconnue", 1.0))
    }

    @Test
    fun bufferingCombineCacheEtRecherche() {
        val reducer = StateReducer()
        var state = reducer.reduce(PlayerState(), "paused-for-cache", true)
        assertTrue(state.buffering)
        state = reducer.reduce(state, "seeking", true)
        state = reducer.reduce(state, "paused-for-cache", false)
        assertTrue(state.buffering, "recherche encore en cours")
        state = reducer.reduce(state, "seeking", false)
        assertFalse(state.buffering)
    }

    @Test
    fun pistesDepuisLeJson() {
        val state = StateReducer().reduce(PlayerState(), "track-list", """[{"id":1,"type":"audio","lang":"fre","selected":true}]""")
        assertEquals(listOf(Track(1, TrackKind.Audio, language = "fre", selected = true)), state.tracks)
    }

    @Test
    fun nouveauFichierGardeLeSon() {
        val reducer = StateReducer()
        val before = PlayerState(positionSec = 100.0, durationSec = 200.0, volume = 40, muted = true, speed = 1.25, started = true,
            tracks = listOf(Track(1, TrackKind.Audio)))
        val after = reducer.reset(before)
        assertEquals(PlayerState(paused = false, buffering = true, volume = 40, muted = true, speed = 1.25), after)
    }
}

class VideoGeometryTest {
    @Test
    fun tailleDeRenduJamaisAuDelaDeLaVideo() {
        // Plein écran 4K, vidéo 1080p : rendu à 1080p, Skia agrandit.
        assertEquals(Size(1920, 1080), VideoGeometry.renderSize(Size(1920, 1080), Size(3840, 2160)))
        // Fenêtre plus petite : rendu à la taille utile.
        assertEquals(Size(960, 540), VideoGeometry.renderSize(Size(1920, 1080), Size(960, 700)))
        // Format cinéma dans une vue 16:9.
        assertEquals(Size(1280, 532), VideoGeometry.renderSize(Size(1920, 800), Size(1280, 720)))
        // Dimension impaire arrondie au pair.
        assertEquals(Size(640, 266), VideoGeometry.renderSize(Size(1920, 800), Size(640, 480)))
        assertTrue(VideoGeometry.renderSize(Size(0, 0), Size(100, 100)).isEmpty)
        assertTrue(VideoGeometry.renderSize(Size(1920, 1080), Size(0, 0)).isEmpty)
    }

    @Test
    fun ajustementCentre() {
        fun FitRect.rounded() = listOf(left, top, width, height).map { Math.round(it * 100) / 100f }
        assertEquals(listOf(0f, 60f, 1280f, 600f), VideoGeometry.fit(Size(1920, 900), 1280f, 720f).rounded())
        assertEquals(listOf(160f, 0f, 960f, 720f), VideoGeometry.fit(Size(640, 480), 1280f, 720f).rounded())
        assertEquals(FitRect(0f, 0f, 0f, 0f), VideoGeometry.fit(Size(0, 0), 1280f, 720f))
    }

    @Test
    fun pasAligneSur64Octets() {
        assertEquals(7680, VideoGeometry.stride(1920))
        assertEquals(5120, VideoGeometry.stride(1280))
        assertEquals(2176, VideoGeometry.stride(534))
    }
}
