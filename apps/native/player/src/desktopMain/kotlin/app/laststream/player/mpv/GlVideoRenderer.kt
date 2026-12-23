package app.laststream.player.mpv

import androidx.compose.runtime.mutableLongStateOf
import com.sun.jna.CallbackThreadInitializer
import com.sun.jna.Memory
import com.sun.jna.Native
import com.sun.jna.Pointer
import com.sun.jna.ptr.PointerByReference
import org.jetbrains.skia.BackendTexture
import org.jetbrains.skia.Canvas
import org.jetbrains.skia.ColorAlphaType
import org.jetbrains.skia.ColorType
import org.jetbrains.skia.DirectContext
import org.jetbrains.skia.Image
import org.jetbrains.skia.Rect
import org.jetbrains.skia.SamplingMode
import org.jetbrains.skia.SurfaceOrigin
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.roundToInt

/**
 * Rendu vidéo 100 % GPU par l'API OpenGL de libmpv (`MPV_RENDER_API_TYPE_OPENGL`) directement dans un FBO
 * partagé avec Skia (`Image.adoptTextureFrom`) : zéro copie CPU/RAM, décodage matériel `hwdec=auto-safe`
 * (D3D11VA/NVDEC) et tone-mapping HDR/Dolby Vision natif sur la carte graphique, même en 4K 60 i/s.
 */
internal class GlVideoRenderer(
    private val lib: MpvLib,
    private val mpv: Pointer,
    private val onFirstFrame: () -> Unit,
    private val onContextReady: () -> Unit = {},
    private val glOps: GlOps = GlInterop,
    private val adoptImage: (DirectContext?, GlFbo) -> Pair<BackendTexture?, Image?> = ::adoptGlTexture,
) : AutoCloseable {
    val frames = mutableLongStateOf(0L)

    private val ptrSize = Native.POINTER_SIZE.toLong()
    private val paramSize = ptrSize * 2
    private val renderParams = Memory(paramSize * 4)
    private val fboStruct = Memory(16)
    private val flipY = Memory(4).apply { setInt(0, 1) }
    private val noBlock = Memory(4).apply { setInt(0, 0) }

    private val redrawPosted = AtomicBoolean(false)
    private val capturePending = AtomicReference<CompletableFuture<RawFrame?>?>(null)
    private val closeLatch = CountDownLatch(1)

    @Volatile private var closed = false
    @Volatile private var closing = false
    @Volatile private var glFailed = false
    private var missingContextFrames = 0
    private var firstFrameSent = false
    private var ctx: Pointer? = null
    private var fbo: GlFbo? = null
    private var backendTexture: BackendTexture? = null
    private var skiaImage: Image? = null

    private val getProcAddress = MpvGetProcAddressCallback { _, name -> glOps.getProcAddress(name) }
    private val updateCallback = MpvUpdateCallback {
        if (!closed) SwVideoRenderer.scheduleRedraw(redrawPosted) { frames.longValue = frames.longValue + 1 }
    }

    init {
        Native.setCallbackThreadInitializer(updateCallback, CallbackThreadInitializer(true, false, "mpv-gl-maj"))
    }

    val isAvailable: Boolean get() = !glFailed && !closed
    val isContextReady: Boolean get() = ctx != null

    fun clear() {
        firstFrameSent = false
        SwVideoRenderer.scheduleRedraw(redrawPosted) { frames.longValue = frames.longValue + 1 }
    }

    /** Capture les pixels RGBX du FBO courant sur le fil OpenGL (appelé uniquement en pause). */
    fun captureRawFrame(timeoutMs: Long = 1_200L): RawFrame? {
        if (closed || ctx == null) return null
        val future = CompletableFuture<RawFrame?>()
        capturePending.getAndSet(future)?.complete(null)
        SwVideoRenderer.scheduleRedraw(redrawPosted) { frames.longValue = frames.longValue + 1 }
        return runCatching { future.get(timeoutMs, TimeUnit.MILLISECONDS) }.getOrNull()
    }

    /** Dessine la trame vidéo courante sur le [Canvas] Skia OpenGL sans aucune recopie CPU. */
    fun draw(canvas: Canvas, viewWidth: Float, viewHeight: Float, directContext: DirectContext? = null): Boolean {
        val gr = directContext?.takeIf { !it.isClosed } ?: canvas.recordingContext
        return drawInternal(canvas, viewWidth, viewHeight, gr, hasDirectContext = gr != null)
    }

    internal fun drawInternal(
        canvas: Canvas?,
        viewWidth: Float,
        viewHeight: Float,
        gr: DirectContext?,
        hasDirectContext: Boolean,
    ): Boolean {
        if (closing) {
            releaseOnGlThread()
            return false
        }
        if (closed || glFailed) return false
        if (!hasDirectContext) {
            if (++missingContextFrames >= MAX_WAIT_CONTEXT_FRAMES) {
                glFailed = true
            } else {
                SwVideoRenderer.scheduleRedraw(redrawPosted) { frames.longValue = frames.longValue + 1 }
            }
            return false
        }
        missingContextFrames = 0
        val renderCtx = ensureContext() ?: return false
        val w = viewWidth.roundToInt().coerceAtLeast(2)
        val h = viewHeight.roundToInt().coerceAtLeast(2)
        val targetFbo = ensureFbo(gr, w, h) ?: return false

        val flags = lib.mpv_render_context_update(renderCtx)
        val newFrame = (flags and Mpv.RENDER_UPDATE_FRAME) != 0L
        if (newFrame || !firstFrameSent) {
            renderIntoFbo(gr, renderCtx, targetFbo, newFrame)
        }
        capturePending.getAndSet(null)?.let { future ->
            val rgbx = glOps.readFboRgbx(targetFbo)
            gr?.resetGLAll()
            future.complete(rgbx?.let { RawFrame(targetFbo.width, targetFbo.height, it) })
        }
        val image = skiaImage ?: return true
        canvas?.drawImageRect(
            image,
            Rect.makeWH(image.width.toFloat(), image.height.toFloat()),
            Rect.makeXYWH(0f, 0f, viewWidth, viewHeight),
            SamplingMode.LINEAR,
            null,
            true,
        )
        return true
    }

    private fun ensureContext(): Pointer? {
        ctx?.let { return it }
        if (!glOps.hasCurrentContext()) {
            glFailed = true
            return null
        }
        val apiType = Memory(8).apply { setString(0, Mpv.RENDER_API_TYPE_OPENGL, "US-ASCII") }
        val initParams = Memory(ptrSize * 2).apply {
            setPointer(0, com.sun.jna.CallbackReference.getFunctionPointer(getProcAddress))
            setPointer(ptrSize, null)
        }
        val create = Memory(paramSize * 3)
        setParam(create, 0, Mpv.RENDER_PARAM_API_TYPE, apiType)
        setParam(create, 1, Mpv.RENDER_PARAM_OPENGL_INIT_PARAMS, initParams)
        setParam(create, 2, Mpv.RENDER_PARAM_INVALID, null)
        val ref = PointerByReference()
        val err = lib.mpv_render_context_create(ref, mpv, create)
        if (err < 0) {
            glFailed = true
            return null
        }
        val created = ref.value
        ctx = created
        lib.mpv_render_context_set_update_callback(created, updateCallback, null)
        // Passe le décodage matériel en zéro copie GPU (d3d11va / nvdec) dès que le contexte OpenGL est actif.
        lib.mpv_set_property_string(mpv, "hwdec", "auto-safe")
        onContextReady()
        return created
    }

    private fun ensureFbo(gr: DirectContext?, width: Int, height: Int): GlFbo? {
        val current = fbo
        if (current != null && current.width == width && current.height == height) {
            return current
        }
        releaseFbo()
        gr?.flush()
        val created = glOps.createFbo(width, height) ?: return null
        val (bt, img) = adoptImage(gr, created)
        gr?.resetGLAll()
        fbo = created
        backendTexture = bt
        skiaImage = img
        return created
    }

    private fun renderIntoFbo(gr: DirectContext?, renderCtx: Pointer, target: GlFbo, newFrame: Boolean) {
        gr?.flush()
        fboStruct.setInt(0, target.fboId)
        fboStruct.setInt(4, target.width)
        fboStruct.setInt(8, target.height)
        fboStruct.setInt(12, GlInterop.GL_RGBA8)
        setParam(renderParams, 0, Mpv.RENDER_PARAM_OPENGL_FBO, fboStruct)
        setParam(renderParams, 1, Mpv.RENDER_PARAM_FLIP_Y, flipY)
        setParam(renderParams, 2, Mpv.RENDER_PARAM_BLOCK_FOR_TARGET_TIME, noBlock)
        setParam(renderParams, 3, Mpv.RENDER_PARAM_INVALID, null)
        val err = lib.mpv_render_context_render(renderCtx, renderParams)
        lib.mpv_render_context_report_swap(renderCtx)
        gr?.resetGLAll()
        if (err >= 0 && newFrame && !firstFrameSent) {
            firstFrameSent = true
            onFirstFrame()
        }
    }

    private fun releaseFbo() {
        skiaImage?.close()
        skiaImage = null
        backendTexture?.close()
        backendTexture = null
        fbo?.let { glOps.deleteFbo(it) }
        fbo = null
    }

    private fun setParam(array: Memory, index: Int, type: Int, data: Pointer?) {
        val offset = index * paramSize
        array.setInt(offset, type)
        array.setPointer(offset + ptrSize, data)
    }

    private fun releaseOnGlThread() {
        val c = ctx
        ctx = null
        if (c != null) {
            lib.mpv_render_context_set_update_callback(c, null, null)
            lib.mpv_render_context_free(c)
        }
        releaseFbo()
        closed = true
        closeLatch.countDown()
    }

    override fun close() {
        closeAndReport()
    }

    /** Libère le contexte OpenGL sur le fil GL et indique si la libération synchrone a abouti. */
    fun closeAndReport(): Boolean {
        if (closed) return true
        closing = true
        capturePending.getAndSet(null)?.complete(null)
        ctx?.let { lib.mpv_render_context_set_update_callback(it, null, null) }
        if (ctx == null) {
            closed = true
            closeLatch.countDown()
            return true
        }
        if (glOps.hasCurrentContext()) {
            releaseOnGlThread()
            return true
        }
        SwVideoRenderer.scheduleRedraw(redrawPosted) { frames.longValue = frames.longValue + 1 }
        val done = closeLatch.await(350L, TimeUnit.MILLISECONDS)
        closed = true
        return done
    }

    internal companion object {
        const val MAX_WAIT_CONTEXT_FRAMES = 12

        fun adoptGlTexture(gr: DirectContext?, created: GlFbo): Pair<BackendTexture?, Image?> {
            gr ?: return null to null
            val bt = BackendTexture.makeGL(
                width = created.width,
                height = created.height,
                isMipmapped = false,
                textureId = created.texId,
                textureTarget = GlInterop.GL_TEXTURE_2D,
                textureFormat = GlInterop.GL_RGBA8,
            )
            val img = Image.adoptTextureFrom(
                context = gr,
                backendTexture = bt,
                origin = SurfaceOrigin.TOP_LEFT,
                colorType = ColorType.RGBA_8888,
                alphaType = ColorAlphaType.OPAQUE,
            )
            return bt to img
        }
    }
}
