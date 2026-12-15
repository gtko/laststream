package app.laststream.player.mpv

import app.laststream.player.Track
import app.laststream.player.TrackKind
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class TrackPickerTest {
    private fun a(id: Int, lang: String?, default: Boolean = false, title: String? = null) =
        Track(id, TrackKind.Audio, title = title, language = lang, default = default)
    private fun s(id: Int, lang: String?, forced: Boolean = false, title: String? = null) =
        Track(id, TrackKind.Subtitle, title = title, language = lang, forced = forced)

    // Film américain typique : VO anglaise par défaut, VFF, sous-titres français complets et forcés, anglais.
    private val movie = listOf(
        Track(1, TrackKind.Video),
        a(1, "eng", default = true), a(2, "fre", title = "VFF"), a(3, "eng", title = "Commentaires du réalisateur"),
        s(1, "fre", forced = true), s(2, "fre"), s(3, "eng"), s(4, "eng", title = "SDH"),
    )

    @Test fun frenchViewerGetsFrenchAudioAndOnlyForcedSubs() {
        assertEquals(TrackPicker.Choice(2, 1), TrackPicker.pick(movie, listOf("fr"), listOf("fr")))
    }

    @Test fun originalVersionWithFrenchSubtitles() {
        assertEquals(TrackPicker.Choice(1, 2), TrackPicker.pick(movie, listOf("en"), listOf("fr")))
        // Sans préférence audio : piste par défaut du fichier (VO), sous-titres complets.
        assertEquals(TrackPicker.Choice(1, 2), TrackPicker.pick(movie, emptyList(), listOf("fra")))
    }

    @Test fun englishSubtitlesSkipSdhWhenPossible() {
        assertEquals(3, TrackPicker.pick(movie, listOf("fr"), listOf("en")).subtitleId)
    }

    @Test fun noSubtitlePreferenceKeepsForcedOfTheAudioLanguage() {
        assertEquals(TrackPicker.Choice(2, 1), TrackPicker.pick(movie, listOf("fr"), emptyList()))
        assertEquals(TrackPicker.Choice(1, null), TrackPicker.pick(movie, listOf("en"), emptyList()))
    }

    @Test fun forcedDetectedFromTheTitle() {
        val tracks = listOf(a(1, "fr", default = true), s(5, "fr", title = "Français (forcés)"), s(6, "fr", title = "Français"))
        assertEquals(TrackPicker.Choice(1, 5), TrackPicker.pick(tracks, listOf("fr"), listOf("fr")))
        assertEquals(TrackPicker.Choice(1, 5), TrackPicker.pick(tracks, listOf("fr"), emptyList()))
    }

    @Test fun commentaryIsNeverPreferred() {
        val tracks = listOf(a(1, "en", title = "Commentary", default = true), a(2, "en"))
        assertEquals(2, TrackPicker.pickAudio(tracks, listOf("en"))!!.id)
        assertEquals(2, TrackPicker.pickAudio(tracks, emptyList())!!.id)
    }

    @Test fun missingLanguagesFallBack() {
        assertEquals(TrackPicker.Choice(1, null), TrackPicker.pick(movie, listOf("ja"), listOf("ko")))
        assertNull(TrackPicker.pickAudio(emptyList(), listOf("fr")))
        // Sous-titres voulus absents en complet : la piste forcée de cette langue vaut mieux que rien.
        val onlyForced = listOf(a(1, "ja", default = true), s(1, "fr", forced = true))
        assertEquals(TrackPicker.Choice(1, 1), TrackPicker.pick(onlyForced, listOf("fr"), listOf("fr")))
    }

    @Test fun languageCodesAreNormalised() {
        assertEquals("fr", TrackPicker.normalize("fre"))
        assertEquals("fr", TrackPicker.normalize("FRA"))
        assertEquals("fr", TrackPicker.normalize("fr-CA"))
        assertEquals("pt", TrackPicker.normalize("pt_BR"))
        assertEquals("de", TrackPicker.normalize("ger"))
        assertNull(TrackPicker.normalize("und"))
        assertNull(TrackPicker.normalize(""))
        assertNull(TrackPicker.normalize(null))
    }
}
