package app.laststream.player.mpv

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class SubFontsTest {
    private val mib = 1024L * 1024

    @Test fun picksRobotoFirstAndItsFamily() {
        val sel = SubFonts.select(
            "/data/fonts",
            listOf(
                SubFonts.Font("NotoSansCJK-Regular.ttc", 20 * mib),
                SubFonts.Font("DroidSans.ttf", 200_000),
                SubFonts.Font("Roboto-Regular.ttf", 1 * mib),
                SubFonts.Font("NotoNaskhArabic-Regular.ttf", 150_000),
            ),
        )!!
        assertEquals("Roboto", sel.family)
        assertEquals(listOf("Roboto-Regular.ttf", "DroidSans.ttf", "NotoNaskhArabic-Regular.ttf"), sel.files)
        assertEquals("none", sel.options().toMap()["sub-font-provider"])
    }

    @Test fun neverExceedsTheMemoryBudget() {
        val sel = SubFonts.select(
            "/d",
            listOf(SubFonts.Font("Roboto-Regular.ttf", 9 * mib), SubFonts.Font("NotoSans-Regular.ttf", 5 * mib), SubFonts.Font("DroidSans.ttf", 1 * mib)),
            budget = 10 * mib,
        )!!
        assertEquals(listOf("Roboto-Regular.ttf", "DroidSans.ttf"), sel.files)
    }

    @Test fun fallsBackToAnotherFamily() {
        val sel = SubFonts.select("/d", listOf(SubFonts.Font("DroidSans.ttf", 100_000)))!!
        assertEquals("Droid Sans", sel.family)
    }

    @Test fun nothingKnownMeansDefaults() {
        assertNull(SubFonts.select("/d", listOf(SubFonts.Font("Unknown.ttf", 1000))))
        assertNull(SubFonts.select("/d", listOf(SubFonts.Font("Roboto-Regular.ttf", 0))))
    }
}
