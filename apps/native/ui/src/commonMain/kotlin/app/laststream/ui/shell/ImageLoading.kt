package app.laststream.ui.shell

import androidx.compose.runtime.Composable
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.compose.setSingletonImageLoaderFactory
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import coil3.network.ktor3.KtorNetworkFetcherFactory
import coil3.request.crossfade
import okio.Path.Companion.toPath

/** Cache disque des images : 160 Mo, assez pour les affiches et fonds d'une semaine sans encombrer une box de 2 Go. */
private const val DISK_CACHE_BYTES = 160L * 1024 * 1024

/**
 * Chargeur d'images unique de l'app (Coil 3) : réseau Ktor (même pile HTTP que l'API), cache mémoire borné à 15 % de la
 * mémoire de l'app (une box Android TV de 2 Go donne ~190 Mo à l'app, soit ~28 Mo d'images décodées), 20 % sur bureau,
 * cache disque dans [cacheDir] quand il est fourni. Pas de fondu Coil : `LsImage` fait le sien (420 ms).
 */
fun buildImageLoader(context: PlatformContext, cacheDir: String?, lowMemory: Boolean): ImageLoader =
    ImageLoader.Builder(context)
        .components { add(KtorNetworkFetcherFactory()) }
        .memoryCache { MemoryCache.Builder().maxSizePercent(context, if (lowMemory) 0.15 else 0.2).build() }
        .apply {
            if (cacheDir != null) {
                diskCache { DiskCache.Builder().directory(cacheDir.toPath()).maxSizeBytes(DISK_CACHE_BYTES).build() }
            }
        }
        .crossfade(false)
        .build()

/** Pose le chargeur d'images de l'app (une fois par processus, avant le premier `LsImage`). */
@Composable
fun ConfigureImageLoader(cacheDir: String?, lowMemory: Boolean) {
    setSingletonImageLoaderFactory { context -> buildImageLoader(context, cacheDir, lowMemory) }
}
