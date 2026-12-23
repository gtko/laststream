package app.laststream.player.mpv

import com.sun.jna.Function
import com.sun.jna.Library
import com.sun.jna.Memory
import com.sun.jna.Native
import com.sun.jna.Pointer

/** Tampon hors-écran OpenGL (FBO + texture 2D RGBA8) dans lequel libmpv dessine directement sur le GPU. */
internal data class GlFbo(val fboId: Int, val texId: Int, val width: Int, val height: Int)

/** Opérations OpenGL minimales utilisées par [GlVideoRenderer] (remplaçables dans les tests sans GPU). */
internal interface GlOps {
    fun hasCurrentContext(): Boolean
    fun getProcAddress(name: String): Pointer?
    fun createFbo(width: Int, height: Int): GlFbo?
    fun deleteFbo(fbo: GlFbo)
    fun readFboRgbx(fbo: GlFbo): ByteArray?
}

/**
 * Pont OpenGL minimal via JNA (Windows `opengl32.dll`, Linux `libGL.so.1`) pour `MPV_RENDER_API_TYPE_OPENGL` :
 * résout `get_proc_address` pour libmpv et gère le FBO partagé avec Skia sans dépendance externe.
 */
internal object GlInterop : GlOps {
    const val GL_TEXTURE_2D = 0x0DE1
    const val GL_RGBA = 0x1908
    const val GL_RGBA8 = 0x8058
    const val GL_UNSIGNED_BYTE = 0x1401
    const val GL_TEXTURE_MIN_FILTER = 0x2801
    const val GL_TEXTURE_MAG_FILTER = 0x2800
    const val GL_TEXTURE_WRAP_S = 0x2802
    const val GL_TEXTURE_WRAP_T = 0x2803
    const val GL_LINEAR = 0x2601
    const val GL_CLAMP_TO_EDGE = 0x812F
    const val GL_FRAMEBUFFER = 0x8D40
    const val GL_COLOR_ATTACHMENT0 = 0x8CE0
    const val GL_FRAMEBUFFER_COMPLETE = 0x8CD5

    @Suppress("FunctionName")
    private interface WinOpengl32 : Library {
        fun wglGetCurrentContext(): Pointer?
        fun wglGetProcAddress(name: String): Pointer?
    }

    @Suppress("FunctionName")
    private interface WinKernel32 : Library {
        fun GetModuleHandleA(name: String): Pointer?
        fun GetProcAddress(hModule: Pointer, name: String): Pointer?
    }

    @Suppress("FunctionName")
    private interface LinuxGl : Library {
        fun glXGetCurrentContext(): Pointer?
        fun glXGetProcAddressARB(name: String): Pointer?
    }

    private val isWindows = System.getProperty("os.name", "").lowercase().startsWith("windows")
    private val winGl: WinOpengl32? by lazy { if (isWindows) runCatching { Native.load("opengl32", WinOpengl32::class.java) }.getOrNull() else null }
    private val winKernel: WinKernel32? by lazy { if (isWindows) runCatching { Native.load("kernel32", WinKernel32::class.java) }.getOrNull() else null }
    private val winGlModule: Pointer? by lazy { winKernel?.GetModuleHandleA("opengl32.dll") }
    private val linuxGl: LinuxGl? by lazy { if (!isWindows) runCatching { Native.load("GL", LinuxGl::class.java) }.getOrNull() else null }

    override fun hasCurrentContext(): Boolean = if (isWindows) {
        winGl?.wglGetCurrentContext() != null
    } else {
        linuxGl?.glXGetCurrentContext() != null
    }

    override fun getProcAddress(name: String): Pointer? {
        if (isWindows) {
            val wgl = winGl?.wglGetProcAddress(name)
            if (isValidProcPtr(wgl)) return wgl
            val mod = winGlModule ?: return null
            val core = winKernel?.GetProcAddress(mod, name)
            return if (isValidProcPtr(core)) core else null
        }
        val ptr = linuxGl?.glXGetProcAddressARB(name)
        return if (isValidProcPtr(ptr)) ptr else null
    }

    internal fun isValidProcPtr(ptr: Pointer?): Boolean {
        if (ptr == null) return false
        val peer = Pointer.nativeValue(ptr)
        return peer != 0L && peer != 1L && peer != 2L && peer != 3L && peer != -1L
    }

    private fun fn(name: String): Function? = getProcAddress(name)?.let { Function.getFunction(it) }

    override fun createFbo(width: Int, height: Int): GlFbo? {
        if (width <= 0 || height <= 0) return null
        val genTex = fn("glGenTextures") ?: return null
        val bindTex = fn("glBindTexture") ?: return null
        val texImage = fn("glTexImage2D") ?: return null
        val texParam = fn("glTexParameteri") ?: return null
        val genFbo = fn("glGenFramebuffers") ?: return null
        val bindFbo = fn("glBindFramebuffer") ?: return null
        val attach = fn("glFramebufferTexture2D") ?: return null
        val checkStatus = fn("glCheckFramebufferStatus") ?: return null

        val texBuf = Memory(4)
        val fboBuf = Memory(4)
        genTex.invokeVoid(arrayOf(1, texBuf))
        val texId = texBuf.getInt(0)
        bindTex.invokeVoid(arrayOf(GL_TEXTURE_2D, texId))
        texParam.invokeVoid(arrayOf(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR))
        texParam.invokeVoid(arrayOf(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR))
        texParam.invokeVoid(arrayOf(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE))
        texParam.invokeVoid(arrayOf(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE))
        texImage.invokeVoid(arrayOf(GL_TEXTURE_2D, 0, GL_RGBA8, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, null))

        genFbo.invokeVoid(arrayOf(1, fboBuf))
        val fboId = fboBuf.getInt(0)
        bindFbo.invokeVoid(arrayOf(GL_FRAMEBUFFER, fboId))
        attach.invokeVoid(arrayOf(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texId, 0))
        val status = checkStatus.invokeInt(arrayOf(GL_FRAMEBUFFER))
        bindFbo.invokeVoid(arrayOf(GL_FRAMEBUFFER, 0))
        bindTex.invokeVoid(arrayOf(GL_TEXTURE_2D, 0))
        if (status != GL_FRAMEBUFFER_COMPLETE) {
            deleteFbo(GlFbo(fboId, texId, width, height))
            return null
        }
        return GlFbo(fboId, texId, width, height)
    }

    override fun deleteFbo(fbo: GlFbo) {
        val fboBuf = Memory(4).apply { setInt(0, fbo.fboId) }
        val texBuf = Memory(4).apply { setInt(0, fbo.texId) }
        fn("glDeleteFramebuffers")?.invokeVoid(arrayOf(1, fboBuf))
        fn("glDeleteTextures")?.invokeVoid(arrayOf(1, texBuf))
    }

    /** Lit les pixels RGBA du FBO courant (utilisé uniquement à la pause pour « Qui est à l'écran ? »). */
    override fun readFboRgbx(fbo: GlFbo): ByteArray? {
        val bindFbo = fn("glBindFramebuffer") ?: return null
        val readPixels = fn("glReadPixels") ?: return null
        val size = fbo.width.toLong() * fbo.height.toLong() * 4L
        if (size <= 0L || size > 64L * 1024L * 1024L) return null
        val buf = Memory(size)
        bindFbo.invokeVoid(arrayOf(GL_FRAMEBUFFER, fbo.fboId))
        readPixels.invokeVoid(arrayOf(0, 0, fbo.width, fbo.height, GL_RGBA, GL_UNSIGNED_BYTE, buf))
        bindFbo.invokeVoid(arrayOf(GL_FRAMEBUFFER, 0))
        return buf.getByteArray(0, size.toInt())
    }

    /** Recherche bornée du [org.jetbrains.skia.DirectContext] actif dans une fenêtre ComposeWindow ou un SkiaLayer. */
    fun findDirectContext(root: Any?): org.jetbrains.skia.DirectContext? {
        val layer = findSkiaLayer(root) ?: root
        return findDirectContextRec(layer, 0, java.util.Collections.newSetFromMap(java.util.IdentityHashMap()))
    }

    internal fun findSkiaLayer(obj: Any?): Any? {
        if (obj == null) return null
        if (obj is org.jetbrains.skiko.SkiaLayer) return obj
        if (obj is java.awt.Container) {
            for (child in obj.components) {
                findSkiaLayer(child)?.let { return it }
            }
        }
        return null
    }

    private fun findDirectContextRec(obj: Any?, depth: Int, seen: MutableSet<Any>): org.jetbrains.skia.DirectContext? {
        if (obj == null || depth > 8 || !seen.add(obj)) return null
        if (obj is org.jetbrains.skia.DirectContext) return obj
        var cls: Class<*>? = obj.javaClass
        while (cls != null && cls != Any::class.java) {
            if (isSkikoFieldOwner(cls.name)) {
                for (field in cls.declaredFields) {
                    val value = runCatching { field.isAccessible = true; field.get(obj) }.getOrNull()
                    findDirectContextRec(value, depth + 1, seen)?.let { return it }
                }
            }
            cls = cls.superclass
        }
        return null
    }

    private fun isSkikoFieldOwner(className: String): Boolean =
        className.startsWith("org.jetbrains.skiko") || className.startsWith("org.jetbrains.skia")
}
