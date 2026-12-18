package app.laststream.player.mpv

import androidx.compose.runtime.mutableLongStateOf
import com.sun.jna.CallbackThreadInitializer
import com.sun.jna.Memory
import com.sun.jna.Native
import com.sun.jna.Pointer
import com.sun.jna.ptr.PointerByReference
import org.jetbrains.skia.Bitmap
import org.jetbrains.skia.ColorAlphaType
import org.jetbrains.skia.ColorType
import org.jetbrains.skia.Image
import org.jetbrains.skia.ImageInfo
import org.jetbrains.skia.IRect
import java.lang.management.ManagementFactory
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.locks.ReentrantLock
import javax.swing.SwingUtilities
import kotlin.concurrent.withLock

/** Image prête pour l'interface ; `image == null` efface la surface (nouveau fichier, arrêt). */
internal class VideoFrame(val image: Image?)

/** Pixels RGBX (4 octets/pixel) capturés à la demande depuis le tampon courant. */
internal class RawFrame(val width: Int, val height: Int, val rgbx: ByteArray)

/** Mesures du rendu, lues par le test de fumée et le journal de mise au point. */
internal class RenderStats {
    @Volatile var frames = 0L
    /** Temps mur de mpv_render_context_render : comprend l'attente de l'heure d'affichage de l'image (voulue). */
    @Volatile var renderNanos = 0L
    /** Temps CPU du fil de rendu pendant mpv_render_context_render : le vrai coût de la conversion et des sous-titres. */
    @Volatile var renderCpuNanos = 0L
    @Volatile var copyNanos = 0L
    @Volatile var maxFrameNanos = 0L
    @Volatile var lastSize = Size(0, 0)
    @Volatile var pointerAligned64 = true
}

/**
 * Rendu vidéo par l'API logicielle de mpv (`MPV_RENDER_API_TYPE_SW`), sur un fil dédié :
 *  1. mpv signale une image à afficher (rappel de mise à jour, depuis un de ses fils) ;
 *  2. le fil de rendu demande à mpv de la dessiner (conversion YUV → RGB, sous-titres libass compris) dans un tampon
 *     Skia à la taille utile (voir [VideoGeometry.renderSize]) ;
 *  3. il en fait une [Image] Skia immuable (une recopie de ~8 Mo en 1080p) et la confie à l'interface ;
 *  4. l'interface la dessine sous les commandes Compose, mise à l'échelle par le GPU (voir `VideoSurface`).
 * L'interface reçoit toujours des images entières : pas de déchirure. Choix et mesures : player/DESKTOP.md.
 */
internal class SwVideoRenderer(
    private val lib: MpvLib,
    mpv: Pointer,
    private val onFirstFrame: () -> Unit,
) : AutoCloseable {
    private val ctx: Pointer
    private val lock = ReentrantLock()
    private val wakeUp = lock.newCondition()
    private var wake = false
    private var forceRedraw = false
    private var closed = false
    private var firstFrameSent = false

    @Volatile private var view = Size(0, 0)
    @Volatile private var video = Size(0, 0)

    private val pending = AtomicReference<VideoFrame?>(null)
    private val capturePending = AtomicReference<CompletableFuture<RawFrame?>?>(null)
    private val redrawPosted = AtomicBoolean(false)
    private var lastShiftPx = 0

    /** Compteur d'images, lu par `VideoSurface` pendant le dessin : chaque image nouvelle invalide le seul dessin. */
    val frames = mutableLongStateOf(0L)
    val stats = RenderStats()

    // Paramètres natifs réutilisés d'une image à l'autre.
    private val ptrSize = Native.POINTER_SIZE.toLong()
    private val paramSize = ptrSize * 2 // struct mpv_render_param { int type; void *data; } (alignée sur un pointeur)
    private val params = Memory(paramSize * 6)
    private val swSize = Memory(8)
    private val swFormat = Memory(8).apply { setString(0, "bgr0", "US-ASCII") }
    private val swStride = Memory(Native.SIZE_T_SIZE.toLong())
    private val skip = Memory(4).apply { setInt(0, 1) }

    private var bitmap: Bitmap? = null
    // Mesure CPU facultative : le module java.management peut manquer d'un Java réduit (paquet jpackage), et une simple
    // statistique ne doit jamais empêcher la lecture.
    private val threads = runCatching { ManagementFactory.getThreadMXBean() }.getOrNull()
    private var bitmapSize = Size(0, 0)

    // Référence forte : JNA ne garde pas le rappel, le ramasse-miettes le libérerait sous les pieds de mpv.
    private val updateCallback = MpvUpdateCallback { signal(force = false) }

    private val thread: Thread

    init {
        // Fil natif de mpv attaché une fois pour toutes à la JVM (en démon) plutôt qu'à chaque rappel.
        Native.setCallbackThreadInitializer(updateCallback, CallbackThreadInitializer(true, false, "mpv-maj-rendu"))
        val apiType = Memory(8).apply { setString(0, Mpv.RENDER_API_TYPE_SW, "US-ASCII") }
        val create = Memory(paramSize * 2)
        setParam(create, 0, Mpv.RENDER_PARAM_API_TYPE, apiType)
        setParam(create, 1, Mpv.RENDER_PARAM_INVALID, null)
        val ref = PointerByReference()
        val err = lib.mpv_render_context_create(ref, mpv, create)
        check(err >= 0) { "mpv_render_context_create : ${lib.mpv_error_string(err)}" }
        ctx = ref.value
        lib.mpv_render_context_set_update_callback(ctx, updateCallback, null)
        thread = Thread(::loop, "mpv-rendu").apply {
            isDaemon = true
            priority = Thread.MAX_PRIORITY - 1
            start()
        }
    }

    /** Taille de la surface en pixels (0 × 0 : surface retirée, mpv avance sans dessiner). */
    fun setViewSize(width: Int, height: Int) {
        val next = Size(width, height)
        if (next != view) { view = next; signal(force = true) }
    }

    /** Taille d'affichage de la vidéo (`dwidth` × `dheight`). */
    fun setVideoSize(width: Int, height: Int) {
        val next = Size(width, height)
        if (next != video) { video = next; signal(force = true) }
    }

    /** Efface l'image affichée (nouveau chargement, arrêt). */
    fun clear() {
        lock.withLock { firstFrameSent = false }
        publish(VideoFrame(null))
    }

    /** Prend l'image en attente, s'il y en a une ; l'appelant en devient propriétaire (il la ferme). */
    fun takeFrame(): VideoFrame? = pending.getAndSet(null)

    /** Capture les pixels RGBX de l'image courante sur le fil de rendu (sans bloquer l'interface). */
    fun captureRawFrame(timeoutMs: Long = 1_200L): RawFrame? {
        if (closed) return null
        val future = CompletableFuture<RawFrame?>()
        capturePending.getAndSet(future)?.complete(null)
        signal(force = false)
        return runCatching { future.get(timeoutMs, TimeUnit.MILLISECONDS) }.getOrNull()
    }

    private fun publish(frame: VideoFrame) {
        // L'image remplacée n'a jamais été prise par l'interface : on peut la fermer ici sans risque.
        pending.getAndSet(frame)?.image?.close()
        // Notifie Compose directement sur l'EDT Swing (coalescé) sans verrou Snapshot depuis le fil de rendu.
        scheduleRedraw(redrawPosted) { frames.longValue = frames.longValue + 1 }
    }

    private fun signal(force: Boolean) {
        lock.withLock {
            wake = true
            if (force) forceRedraw = true
            wakeUp.signal()
        }
    }

    private fun loop() {
        while (true) {
            val forced: Boolean
            lock.withLock {
                while (!wake && !closed) wakeUp.await()
                if (closed) return
                wake = false
                forced = forceRedraw
                forceRedraw = false
            }
            // Obligatoire après chaque rappel ; indique si une nouvelle image est due.
            val flags = lib.mpv_render_context_update(ctx)
            val newFrame = flags and Mpv.RENDER_UPDATE_FRAME != 0L
            val wantsCapture = capturePending.get() != null
            if (newFrame || forced || (wantsCapture && bitmap == null)) render(newFrame)
            capturePending.getAndSet(null)?.complete(snapshotBitmap())
        }
    }

    private fun snapshotBitmap(): RawFrame? {
        val bmp = bitmap ?: return null
        val size = bitmapSize
        return readRgbxFromBitmap(bmp, size.width, size.height, lastShiftPx)
    }

    private fun render(newFrame: Boolean) {
        // Plafonne la surface logicielle à 1080p (Skia met à l'échelle sur GPU) : évite les recopies 4K de 33 Mo/image sur CPU.
        val cappedView = Size(view.width.coerceAtMost(MAX_SW_WIDTH), view.height.coerceAtMost(MAX_SW_HEIGHT))
        val target = VideoGeometry.renderSize(video, cappedView)
        if (target.isEmpty) {
            // Pas de surface ou taille inconnue : mpv avance quand même (sinon sa sortie vidéo attendrait), sans dessiner.
            setParam(params, 0, Mpv.RENDER_PARAM_SKIP_RENDERING, skip)
            setParam(params, 1, Mpv.RENDER_PARAM_INVALID, null)
            if (lib.mpv_render_context_render(ctx, params) >= 0 && newFrame) markFirstFrame()
            return
        }
        val bmp = ensureBitmap(target)
        val stride = VideoGeometry.stride(target.width + ALIGN_PADDING_PX)
        val base = bmp.peekPixels()?.use { it.addr } ?: return
        // mpv veut un pointeur aligné sur 64 octets (chemins SIMD) ; Skia n'aligne que sur 16. Le tampon a 16 pixels de
        // marge par ligne : on décale le début de l'image jusqu'à l'adresse alignée, puis on n'en garde que la zone utile.
        val shiftBytes = ((64 - base % 64) % 64).toInt()
        val shiftPx = shiftBytes / 4
        lastShiftPx = shiftPx
        stats.pointerAligned64 = (base + shiftBytes) % 64 == 0L
        swSize.setInt(0, target.width)
        swSize.setInt(4, target.height)
        if (Native.SIZE_T_SIZE == 8) swStride.setLong(0, stride.toLong()) else swStride.setInt(0, stride)
        setParam(params, 0, Mpv.RENDER_PARAM_SW_SIZE, swSize)
        setParam(params, 1, Mpv.RENDER_PARAM_SW_FORMAT, swFormat)
        setParam(params, 2, Mpv.RENDER_PARAM_SW_STRIDE, swStride)
        setParam(params, 3, Mpv.RENDER_PARAM_SW_POINTER, Pointer(base + shiftBytes))
        setParam(params, 4, Mpv.RENDER_PARAM_INVALID, null)

        val cpu0 = (threads?.currentThreadCpuTime ?: 0L)
        val t0 = System.nanoTime()
        val err = lib.mpv_render_context_render(ctx, params)
        val t1 = System.nanoTime()
        val cpu1 = (threads?.currentThreadCpuTime ?: 0L)
        if (err < 0) return
        bmp.notifyPixelsChanged()
        // Bitmap modifiable : Skia recopie la zone utile dans une image immuable, que l'interface garde le temps qu'il faut.
        val image = Bitmap().use { view ->
            check(bmp.extractSubset(view, IRect.makeXYWH(shiftPx, 0, target.width, target.height)))
            Image.makeFromBitmap(view)
        }
        val t2 = System.nanoTime()
        lib.mpv_render_context_report_swap(ctx)
        publish(VideoFrame(image))

        stats.frames++
        stats.renderNanos += t1 - t0
        stats.renderCpuNanos += cpu1 - cpu0
        stats.copyNanos += t2 - t1
        stats.maxFrameNanos = maxOf(stats.maxFrameNanos, t2 - t0)
        stats.lastSize = target
        if (newFrame) markFirstFrame()
    }

    /** `started` du lecteur : première image du fichier, dessinée ou non (surface absente). */
    private fun markFirstFrame() {
        val first = lock.withLock { (!firstFrameSent).also { firstFrameSent = true } }
        if (first) onFirstFrame()
    }

    private fun ensureBitmap(size: Size): Bitmap {
        bitmap?.let { if (bitmapSize == size) return it }
        bitmap?.close()
        val width = size.width + ALIGN_PADDING_PX
        val info = ImageInfo(width, size.height, ColorType.BGRA_8888, ColorAlphaType.OPAQUE)
        return Bitmap().also {
            check(it.allocPixels(info, VideoGeometry.stride(width))) { "Allocation du tampon vidéo ${size.width}×${size.height}" }
            bitmap = it
            bitmapSize = size
        }
    }

    private fun setParam(array: Memory, index: Int, type: Int, data: Pointer?) {
        val offset = index * paramSize
        array.setInt(offset, type)
        array.setPointer(offset + ptrSize, data)
    }

    internal companion object {
        /** Marge par ligne permettant d'aligner le début de l'image sur 64 octets (16 pixels de 4 octets). */
        const val ALIGN_PADDING_PX = 16
        /** Plafond du rendu logiciel SW : au-delà (4K sur écran HiDPI), Skia agrandit sur le GPU sans saturer le CPU. */
        const val MAX_SW_WIDTH = 1920
        const val MAX_SW_HEIGHT = 1080

        /** Coalesce les demandes de redessin vers l'EDT Swing sans bloquer le fil de rendu vidéo. */
        internal fun scheduleRedraw(posted: AtomicBoolean, onDraw: () -> Unit) {
            if (posted.compareAndSet(false, true)) {
                SwingUtilities.invokeLater {
                    posted.set(false)
                    onDraw()
                }
            }
        }

        /** Lit la zone utile `[shiftPx .. shiftPx + width)` d'un [Bitmap] Skia au format `RGB_888X`. */
        fun readRgbxFromBitmap(bmp: Bitmap, width: Int, height: Int, shiftPx: Int = 0): RawFrame? {
            if (width <= 0 || height <= 0 || shiftPx < 0) return null
            val info = ImageInfo(width, height, ColorType.RGB_888X, ColorAlphaType.OPAQUE)
            val bytes = bmp.readPixels(info, width * 4, shiftPx, 0) ?: return null
            return RawFrame(width, height, bytes)
        }
    }

    /** À appeler avant `mpv_terminate_destroy` (sinon mpv attend indéfiniment la libération du contexte). */
    override fun close() {
        lock.withLock {
            if (closed) return
            closed = true
            wakeUp.signal()
        }
        thread.join(2_000)
        lib.mpv_render_context_set_update_callback(ctx, null, null)
        lib.mpv_render_context_free(ctx)
        bitmap?.close()
        bitmap = null
        capturePending.getAndSet(null)?.complete(null)
        pending.getAndSet(null)?.image?.close()
    }
}
