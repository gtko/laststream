package app.laststream.player.mpv

import com.sun.jna.Pointer
import com.sun.jna.ptr.PointerByReference
import org.jetbrains.skia.PixelGeometry
import org.jetbrains.skiko.SkiaLayer
import org.jetbrains.skiko.SkiaLayerAnalytics
import org.jetbrains.skiko.SkiaLayerProperties
import java.lang.reflect.Proxy
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.swing.JPanel
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

class GlVideoRendererTest {

    private class FakeGlOps(
        var currentContext: Boolean = true,
        var failCreateFbo: Boolean = false,
    ) : GlOps {
        val created = mutableListOf<GlFbo>()
        val deleted = mutableListOf<GlFbo>()
        private var nextId = 1

        override fun hasCurrentContext(): Boolean = currentContext
        override fun getProcAddress(name: String): Pointer? = Pointer(0x1000L)
        override fun createFbo(width: Int, height: Int): GlFbo? {
            if (failCreateFbo || width <= 0 || height <= 0) return null
            return GlFbo(nextId++, nextId++, width, height).also { created += it }
        }

        override fun deleteFbo(fbo: GlFbo) {
            deleted += fbo
        }

        override fun readFboRgbx(fbo: GlFbo): ByteArray = ByteArray(fbo.width * fbo.height * 4) { 0x7F }
    }

    private class StubMpv(
        var createResult: Int = 0,
        var updateFlags: Long = Mpv.RENDER_UPDATE_FRAME,
        var renderResult: Int = 0,
    ) {
        val propsSet = mutableListOf<Pair<String, String>>()
        val renderCalls = AtomicInteger(0)
        val swapCalls = AtomicInteger(0)
        val freeCalls = AtomicInteger(0)
        var updateCb: MpvUpdateCallback? = null

        val lib: MpvLib = Proxy.newProxyInstance(
            MpvLib::class.java.classLoader,
            arrayOf(MpvLib::class.java),
        ) { _, method, args ->
            when (method.name) {
                "mpv_render_context_create" -> {
                    if (createResult >= 0) (args[0] as PointerByReference).value = Pointer(0x2000L)
                    createResult
                }
                "mpv_render_context_set_update_callback" -> {
                    updateCb = args[1] as MpvUpdateCallback?
                    Unit
                }
                "mpv_set_property_string" -> {
                    propsSet += (args[1] as String) to (args[2] as String)
                    0
                }
                "mpv_render_context_update" -> updateFlags
                "mpv_render_context_render" -> {
                    renderCalls.incrementAndGet()
                    renderResult
                }
                "mpv_render_context_report_swap" -> {
                    swapCalls.incrementAndGet()
                    Unit
                }
                "mpv_render_context_free" -> {
                    freeCalls.incrementAndGet()
                    Unit
                }
                else -> 0
            }
        } as MpvLib
    }

    @Test
    fun findSkiaLayerTrouveLaCoucheDansUnConteneurSwing() {
        val layer = SkiaLayer(
            properties = SkiaLayerProperties(),
            analytics = SkiaLayerAnalytics.Empty,
            pixelGeometry = PixelGeometry.UNKNOWN,
        )
        val inner = JPanel().apply { add(layer) }
        val outer = JPanel().apply { add(inner) }
        assertSame(layer, GlInterop.findSkiaLayer(outer))
        assertNull(GlInterop.findSkiaLayer(null))
        assertNull(GlInterop.findSkiaLayer("pas-un-conteneur"))
        assertNull(GlInterop.findDirectContext(outer))
    }

    @Test
    fun cycleCompletGpuCreationReutilisationRedimensionCaptureEtFermeture() {
        val stub = StubMpv()
        val ops = FakeGlOps(currentContext = true)
        val firstFrames = AtomicInteger(0)
        val readyCalls = AtomicInteger(0)
        val renderer = GlVideoRenderer(
            lib = stub.lib,
            mpv = Pointer(0x100L),
            onFirstFrame = { firstFrames.incrementAndGet() },
            onContextReady = { readyCalls.incrementAndGet() },
            glOps = ops,
            adoptImage = { _, _ -> null to null },
        )

        assertTrue(renderer.isAvailable)
        assertFalse(renderer.isContextReady)
        assertNull(renderer.captureRawFrame(timeoutMs = 50L))

        // Premier dessin : crée le contexte GL, passe hwdec=auto-safe, crée le FBO, rend et signale la 1re trame.
        assertTrue(renderer.drawInternal(null, 1280f, 720f, gr = null, hasDirectContext = true))
        assertTrue(renderer.isContextReady)
        assertEquals(1, readyCalls.get())
        assertEquals(1, firstFrames.get())
        assertTrue(("hwdec" to "auto-safe") in stub.propsSet)
        assertEquals(1, ops.created.size)
        assertEquals(1, stub.renderCalls.get())
        assertEquals(1, stub.swapCalls.get())

        // Même taille sans nouvelle trame : réutilise le FBO sans re-rendre.
        stub.updateFlags = 0L
        assertTrue(renderer.drawInternal(null, 1280f, 720f, gr = null, hasDirectContext = true))
        assertEquals(1, ops.created.size)
        assertEquals(0, ops.deleted.size)
        assertEquals(1, stub.renderCalls.get())

        // Redimensionnement + nouvelle trame : recrée le FBO, ne renvoie pas onFirstFrame une seconde fois.
        stub.updateFlags = Mpv.RENDER_UPDATE_FRAME
        assertTrue(renderer.drawInternal(null, 1920f, 1080f, gr = null, hasDirectContext = true))
        assertEquals(2, ops.created.size)
        assertEquals(1, ops.deleted.size)
        assertEquals(1, firstFrames.get())
        assertEquals(2, stub.renderCalls.get())

        // Capture à la pause sur le fil GL.
        val captureFuture = CompletableFuture.supplyAsync { renderer.captureRawFrame(timeoutMs = 1_000L) }
        Thread.sleep(30)
        assertTrue(renderer.drawInternal(null, 1920f, 1080f, gr = null, hasDirectContext = true))
        val raw = captureFuture.get(1, TimeUnit.SECONDS)
        assertNotNull(raw)
        assertEquals(1920, raw.width)
        assertEquals(1080, raw.height)

        // clear() réinitialise firstFrameSent ; updateCallback planifie un redessin.
        renderer.clear()
        stub.updateCb?.invoke(null)

        // Fermeture synchrone sur le fil GL.
        assertTrue(renderer.closeAndReport())
        assertFalse(renderer.isAvailable)
        assertEquals(1, stub.freeCalls.get())
        assertEquals(2, ops.deleted.size)
        assertFalse(renderer.drawInternal(null, 1920f, 1080f, gr = null, hasDirectContext = true))
        // Idempotent.
        renderer.close()
        assertEquals(1, stub.freeCalls.get())
    }

    @Test
    fun basculeEnRepliSiContexteDirectAbsentOuEchecCreationGl() {
        val stub = StubMpv()
        val ops = FakeGlOps(currentContext = true)
        val renderer = GlVideoRenderer(stub.lib, Pointer(0x100L), {}, {}, ops) { _, _ -> null to null }

        repeat(GlVideoRenderer.MAX_WAIT_CONTEXT_FRAMES - 1) {
            assertFalse(renderer.drawInternal(null, 640f, 360f, gr = null, hasDirectContext = false))
            assertTrue(renderer.isAvailable)
        }
        assertFalse(renderer.drawInternal(null, 640f, 360f, gr = null, hasDirectContext = false))
        assertFalse(renderer.isAvailable)
        assertTrue(renderer.closeAndReport())

        // Échec hasCurrentContext() == false -> glFailed immédiatement.
        val noGl = GlVideoRenderer(stub.lib, Pointer(0x100L), {}, {}, FakeGlOps(currentContext = false)) { _, _ -> null to null }
        assertFalse(noGl.drawInternal(null, 640f, 360f, gr = null, hasDirectContext = true))
        assertFalse(noGl.isAvailable)

        // Échec mpv_render_context_create < 0 -> glFailed immédiatement.
        val badMpv = StubMpv(createResult = -1)
        val failCreate = GlVideoRenderer(badMpv.lib, Pointer(0x100L), {}, {}, FakeGlOps(currentContext = true)) { _, _ -> null to null }
        assertFalse(failCreate.drawInternal(null, 640f, 360f, gr = null, hasDirectContext = true))
        assertFalse(failCreate.isAvailable)
    }

    @Test
    fun fermetureHorsFilGlLibereAuProchainDrawEtGereTimeout() {
        val stub = StubMpv()
        val ops = FakeGlOps(currentContext = true)
        val renderer = GlVideoRenderer(stub.lib, Pointer(0x100L), {}, {}, ops) { _, _ -> null to null }
        assertTrue(renderer.drawInternal(null, 640f, 360f, gr = null, hasDirectContext = true))

        // Fermeture depuis un autre fil (hasCurrentContext = false) : libérée par le prochain draw().
        ops.currentContext = false
        val closing = CompletableFuture.supplyAsync { renderer.closeAndReport() }
        Thread.sleep(30)
        assertFalse(renderer.drawInternal(null, 640f, 360f, gr = null, hasDirectContext = true))
        assertTrue(closing.get(1, TimeUnit.SECONDS))
        assertEquals(1, stub.freeCalls.get())

        // Cas timeout : aucun draw() n'arrive avant 350 ms -> renvoie false sans crash.
        val stub2 = StubMpv()
        val ops2 = FakeGlOps(currentContext = true)
        val renderer2 = GlVideoRenderer(stub2.lib, Pointer(0x100L), {}, {}, ops2) { _, _ -> null to null }
        assertTrue(renderer2.drawInternal(null, 640f, 360f, gr = null, hasDirectContext = true))
        ops2.currentContext = false
        assertFalse(renderer2.closeAndReport())
        assertEquals(0, stub2.freeCalls.get())
    }
}
