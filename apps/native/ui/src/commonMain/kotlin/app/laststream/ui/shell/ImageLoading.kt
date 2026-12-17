package app.laststream.ui.shell

import androidx.compose.runtime.Composable
import coil3.ComponentRegistry
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.compose.setSingletonImageLoaderFactory
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import coil3.network.ktor3.KtorNetworkFetcherFactory
import coil3.request.crossfade
import kotlinx.coroutines.Dispatchers
import okio.Path.Companion.toPath

/** Décodeurs d'images propres à chaque plateforme (ex. SVG sur bureau, omis d'Android pour rester sous le budget DEX). */
internal expect fun ComponentRegistry.Builder.addPlatformImageDecoders()

/** Cache disque des images : 160 Mo, assez pour les affiches et fonds d'une semaine sans encombrer une box de 2 Go. */
private const val DISK_CACHE_BYTES = 160L * 1024 * 1024

/**
 * Un seul cache Coil par processus. La limite la plus basse entre le budget de la cible et 20 % du tas
 * laisse de la place au lecteur. Le décodage ne monopolise pas tous les cœurs sur une box.
 */
fun buildImageLoader(
    context: PlatformContext,
    cacheDir: String?,
    maxMemoryBytes: Long,
    decodes: Int,
): ImageLoader = ImageLoader.Builder(context)
    .decoderCoroutineContext(Dispatchers.Default.limitedParallelism(decodes.coerceAtLeast(1)))
    .components {
        add(KtorNetworkFetcherFactory())
        addPlatformImageDecoders()
    }
    .memoryCache { MemoryCache.Builder().maxSizeBytes(maxMemoryBytes).build() }
    .apply {
        if (cacheDir != null) {
            diskCache { DiskCache.Builder().directory(cacheDir.toPath()).maxSizeBytes(DISK_CACHE_BYTES).build() }
        }
    }
    .crossfade(false)
    .build()

/** Pose le chargeur d'images de l'app (une fois par processus, avant le premier `LsImage`). */
@Composable
fun ConfigureImageLoader(cacheDir: String?, maxMemoryBytes: Long, decodes: Int) {
    setSingletonImageLoaderFactory { context -> buildImageLoader(context, cacheDir, maxMemoryBytes, decodes) }
}
