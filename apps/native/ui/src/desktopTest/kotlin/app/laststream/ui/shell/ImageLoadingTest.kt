package app.laststream.ui.shell

import app.laststream.core.Platform
import app.laststream.core.PlaybackBudget
import coil3.PlatformContext
import kotlin.test.Test
import kotlin.test.assertEquals

class ImageLoadingTest {
    @Test fun lesCachesNeDependentPasSeulementDuTasDeLaJvm() {
        val heap = Runtime.getRuntime().maxMemory()
        for ((platform, mib) in listOf(Platform.AndroidTv to 24, Platform.AndroidPhone to 48, Platform.Desktop to 96)) {
            val budget = PlaybackBudget.forDevice(platform)
            val loader = buildImageLoader(PlatformContext.INSTANCE, null, budget.imageBytes(heap), budget.decodes)
            try {
                assertEquals(minOf(heap / 5, mib * 1048576L), loader.memoryCache?.maxSize)
            } finally {
                loader.shutdown()
            }
        }
    }
}
