package app.laststream.player

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.hardware.display.DisplayManager
import android.media.MediaCodecList
import android.os.Build
import android.system.Os
import android.util.Log
import android.view.Display
import app.laststream.player.mpv.MpvConfig
import app.laststream.player.mpv.SubFonts
import dev.jdtech.mpv.MPVLib
import java.io.File
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Initialisation du lecteur Android, à appeler une fois au démarrage, avant [createPlayerEngine] :
 *
 * ```kotlin
 * class MainActivity : ComponentActivity() {
 *     override fun onCreate(savedInstanceState: Bundle?) {
 *         super.onCreate(savedInstanceState)
 *         PlayerAndroid.init(this) // garde le Context applicatif, préchauffe libmpv sur un fil d'arrière-plan
 *         …
 *     }
 * }
 * ```
 *
 * Appels suivants sans effet. Le préchauffage (fil « mpv-prewarm », priorité basse) prépare hors du fil principal ce qui
 * coûte au premier « Lecture » : chargement des bibliothèques natives, instance mpv prête (gardée en réserve, voir
 * [takeInstance]), certificats du système en PEM pour TLS, dossier des polices de sous-titres, décodeurs matériels.
 */
object PlayerAndroid {
    private const val TAG = "LaststreamMpv"
    /** `onLowMemory` traité comme le niveau le plus fort de `onTrimMemory` (TRIM_MEMORY_COMPLETE, constante dépréciée). */
    private const val LOW_MEMORY_LEVEL = 80

    @Volatile private var appContext: Context? = null
    private val started = AtomicBoolean(false)

    /** Appareil (mémoire, TV), connu dès [init]. */
    @Volatile internal var device = MpvConfig.Device(0L, false)
        private set

    @Volatile private var caFile: String? = null
    @Volatile private var caDone = false
    @Volatile private var fonts: SubFonts.Selection? = null
    @Volatile private var fontsDone = false
    @Volatile internal var capabilities = PlayerCapabilities(frameCapture = true).withPlayerFeatures()
        private set

    /** Instance mpv libre (préchauffée, ou rendue par un lecteur libéré) : une seule, pour la mémoire des box 2 Go. */
    private var spare: MPVLib? = null
    @Volatile private var libFailed = false

    /** User-Agent d'origine de mpv, rétabli quand un chargement n'en donne pas (l'instance passe d'un lecteur à l'autre). */
    @Volatile internal var defaultUserAgent: String? = null
        private set

    /** Lecteurs vivants, pour la pression mémoire. */
    internal val engines = CopyOnWriteArraySet<MpvEngine>()

    fun init(context: Context) {
        if (!started.compareAndSet(false, true)) return
        val app = context.applicationContext
        appContext = app
        device = MpvConfig.Device(totalMem(app), isTv(app))
        app.registerComponentCallbacks(object : ComponentCallbacks2 {
            override fun onTrimMemory(level: Int) = PlayerAndroid.onTrimMemory(level)
            override fun onConfigurationChanged(newConfig: Configuration) {}
            @Deprecated("Deprecated in Java")
            override fun onLowMemory() = PlayerAndroid.onTrimMemory(LOW_MEMORY_LEVEL)
        })
        Thread({
            try {
                caFile()
                subFonts()
                capabilities = detectCapabilities(app)
                synchronized(this) { if (spare == null) spare = newInstance() }
            } catch (t: Throwable) {
                Log.w(TAG, "préchauffage du lecteur ignoré", t)
            }
        }, "mpv-prewarm").apply { isDaemon = true; priority = Thread.NORM_PRIORITY - 1 }.start()
    }

    internal fun context(): Context = appContext
        ?: error("PlayerAndroid.init(context) doit être appelé avant createPlayerEngine() (voir MainActivity)")

    /** libmpv se charge-t-il sur cet appareil ? Faux après un échec (architecture, bibliothèque absente). */
    val available: Boolean get() = !libFailed

    /** Pression mémoire du système : tampon de démuxage réduit tout de suite dans chaque lecteur vivant. */
    fun onTrimMemory(level: Int) {
        val trimmed = MpvConfig.trimBufferBytes(level, device.totalMemBytes) ?: return
        for (e in engines) e.trimBuffer(trimmed.first, trimmed.second)
        // En arrière-plan, l'instance de réserve n'a rien à faire en mémoire.
        if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) {
            val s = synchronized(this) { spare.also { spare = null } }
            if (s != null) Thread({ quietly { s.destroy() } }, "mpv-destroy").start()
        }
    }

    // ---------- Instances mpv (appelé hors du fil principal) ----------

    /** Instance prête à servir : la réserve si elle existe, sinon une nouvelle ; null si libmpv ne se charge pas. */
    internal fun takeInstance(): MPVLib? {
        synchronized(this) { spare?.let { spare = null; return it } }
        return newInstance()
    }

    /** Instance rendue par un lecteur libéré (arrêtée, surface détachée) : gardée en réserve, ou détruite s'il y en a déjà une. */
    internal fun giveBack(lib: MPVLib) {
        val keep = synchronized(this) { if (spare == null) { spare = lib; true } else false }
        if (!keep) quietly { lib.destroy() }
    }

    private fun newInstance(): MPVLib? {
        if (libFailed) return null
        val ctx = context()
        return try {
            val m = MPVLib.create(ctx) ?: run { libFailed = true; return null }
            for ((k, v) in MpvConfig.initOptions(device, caFile(), subFonts())) {
                if (m.setOptionString(k, v) < 0) Log.w(TAG, "option $k=$v refusée")
            }
            m.init()
            if (defaultUserAgent == null) defaultUserAgent = m.getPropertyString("user-agent")
            MpvReaders.observeAll(m)
            m
        } catch (t: Throwable) {
            Log.e(TAG, "libmpv indisponible", t)
            libFailed = true
            null
        }
    }

    // ---------- Préparatifs ----------

    /** Autorités de certification du système (PEM) réunies dans un fichier, pour les liens HTTPS lus par ffmpeg. */
    @Synchronized
    private fun caFile(): String? {
        if (caDone) return caFile
        caFile = try {
            val dir = File("/system/etc/security/cacerts")
            val files = dir.listFiles()?.filter { it.isFile }.orEmpty()
            if (files.isEmpty()) null else {
                val f = File(context().cacheDir, "mpv-cacert.pem")
                if (!f.exists() || f.length() == 0L || f.lastModified() < dir.lastModified()) writePemBundle(files, f)
                f.absolutePath
            }
        } catch (t: Throwable) { Log.w(TAG, "certificats illisibles", t); null }
        caDone = true
        return caFile
    }

    /** Certificats PEM réunis dans [target] (écrit à côté puis renommé : jamais de fichier à moitié écrit). */
    private fun writePemBundle(files: List<File>, target: File) {
        val sb = StringBuilder(files.size * 2048)
        for (c in files) {
            val text = c.readText()
            val start = text.indexOf("-----BEGIN CERTIFICATE-----")
            val end = text.indexOf("-----END CERTIFICATE-----")
            if (start >= 0 && end > start) sb.append(text, start, end + 25).append('\n')
        }
        val tmp = File(target.path + ".tmp")
        tmp.writeText(sb.toString())
        tmp.renameTo(target)
    }

    /** Lien symbolique vers une police du système : rien de copié, aucun stockage pris sur la box (copie à défaut). */
    private fun linkFont(font: File, link: File) {
        if (link.exists()) return
        try { Os.symlink(font.absolutePath, link.absolutePath) } catch (t: Throwable) { font.copyTo(link, overwrite = true) }
    }

    /** Dossier `files/mpv-fonts` : liens vers quelques polices du système (voir [SubFonts]), sans fontconfig. */
    @Synchronized
    private fun subFonts(): SubFonts.Selection? {
        if (fontsDone) return fonts
        fonts = try {
            val system = File("/system/fonts")
            val available = system.listFiles()?.filter { it.isFile }?.map { SubFonts.Font(it.name, it.length()) }.orEmpty()
            val dir = File(context().filesDir, "mpv-fonts")
            val sel = SubFonts.select(dir.absolutePath, available)
            if (sel != null) {
                dir.mkdirs()
                val wanted = sel.files.toSet()
                dir.listFiles()?.forEach { if (it.name !in wanted) it.delete() }
                for (name in sel.files) linkFont(File(system, name), File(dir, name))
            }
            sel
        } catch (t: Throwable) { Log.w(TAG, "polices des sous-titres indisponibles", t); null }
        fontsDone = true
        return fonts
    }

    private fun totalMem(c: Context): Long = try {
        val info = ActivityManager.MemoryInfo()
        (c.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(info)
        info.totalMem
    } catch (_: Throwable) { 0L }

    private fun isTv(c: Context): Boolean =
        c.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            (c.resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION

    /** Plafond de résolution (mode d'affichage réel, pas la taille de l'interface) et décodeurs matériels. */
    private fun detectCapabilities(c: Context): PlayerCapabilities {
        val shortSide = try {
            val d = (c.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager).getDisplay(Display.DEFAULT_DISPLAY)
            val modes = d?.supportedModes.orEmpty().toList() + listOfNotNull(d?.mode)
            modes.maxOfOrNull { minOf(it.physicalWidth, it.physicalHeight) } ?: 0
        } catch (_: Throwable) { 0 }
        val hw = HashSet<String>()
        try {
            for (info in MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos) {
                if (info.isEncoder) continue
                val hardware = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) info.isHardwareAccelerated
                else info.name.lowercase().let { n -> listOf("omx.google.", "c2.android.", "omx.ffmpeg.", "c2.ffmpeg.").none { n.startsWith(it) } }
                if (!hardware) continue
                for (mime in info.supportedTypes) when (mime.lowercase()) {
                    "video/avc" -> hw += "avc"
                    "video/hevc" -> hw += "hevc"
                    "video/x-vnd.on2.vp9" -> hw += "vp9"
                    "video/av01" -> hw += "av1"
                    "video/dolby-vision" -> hw += "dolby-vision"
                }
            }
        } catch (_: Throwable) {}
        return PlayerCapabilities(
            maxVideoHeight = MpvConfig.maxVideoHeight(shortSide, device.totalMemBytes),
            hardwareDecoders = hw,
            frameCapture = true,
        ).withPlayerFeatures()
    }
}
