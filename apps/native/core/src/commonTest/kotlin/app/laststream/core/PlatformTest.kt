package app.laststream.core

import app.laststream.core.api.API_BASE
import kotlin.test.Test
import kotlin.test.assertTrue

class PlatformTest {
    @Test fun apiBaseIsHttps() = assertTrue(API_BASE.startsWith("https://"))
}
