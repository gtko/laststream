package app.laststream.ui.screens.detail

import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class DetailResumeTest {
    private val movie = TitleDetail(TitleSummary("1", MediaType.Movie, "Film"), runtimeMin = 100)
    private val series = TitleDetail(TitleSummary("2", MediaType.Series, "Série"))

    @Test
    fun `temps restant d'un film entamé`() {
        // Position connue, durée tirée de la progression.
        assertEquals(1800.0, DetailModel.resumeLeft(movie, TitleSummary("1", MediaType.Movie, "Film", progress = 0.5f), 1800.0))
        // Sans progression : la durée de la fiche.
        assertEquals(5400.0, DetailModel.resumeLeft(movie, null, 600.0))
        // Position de la reprise distante.
        assertEquals(5400.0, DetailModel.resumeLeft(movie, TitleSummary("1", MediaType.Movie, "Film", resumePositionSec = 600.0), null))
        assertNull(DetailModel.resumeLeft(movie, null, null))
        assertNull(DetailModel.resumeLeft(movie, null, 0.0))
        assertNull(DetailModel.resumeLeft(movie, null, 7000.0))
        assertNull(DetailModel.resumeLeft(movie.copy(runtimeMin = null), null, 60.0))
        assertNull(DetailModel.resumeLeft(series, null, 60.0))
    }

    @Test
    fun `barre de reprise seulement pour l'élément repris`() {
        val r = TitleSummary("2", MediaType.Series, "Série", progress = 0.4f, resumeSeason = 1, resumeEpisode = 2)
        assertEquals(0.4f, DetailModel.resumeFraction(series, r, PlayTarget(1, 2, true, 10.0)))
        assertNull(DetailModel.resumeFraction(series, r, PlayTarget(1, 3, true, 10.0)))
        assertNull(DetailModel.resumeFraction(series, r, PlayTarget(1, 2, false, 0.0)))
        assertEquals(0.99f, DetailModel.resumeFraction(movie, TitleSummary("1", MediaType.Movie, "Film", progress = 1f), PlayTarget(null, null, true, 5.0)))
        assertNull(DetailModel.resumeFraction(movie, null, PlayTarget(null, null, true, 5.0)))
    }
}
