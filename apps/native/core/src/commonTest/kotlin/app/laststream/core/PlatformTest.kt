package app.laststream.core

import kotlin.test.Test
import kotlin.test.assertTrue

class PlatformTest {
    @Test fun apiBaseIsHttps() = assertTrue(API_BASE.startsWith("https://"))
}
