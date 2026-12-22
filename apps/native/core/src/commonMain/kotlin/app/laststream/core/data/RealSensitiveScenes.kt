package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.model.SensitiveCategory
import app.laststream.core.model.SensitiveHead
import app.laststream.core.model.SensitiveScoring
import app.laststream.core.repo.SensitiveScenes
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlin.concurrent.Volatile

/**
 * Analyse des scènes sensibles avec ONNX Runtime, le même moteur (et les mêmes fichiers natifs) que « Qui est à l'écran ? ».
 * Une image à la fois : la lecture garde le reste du processeur.
 */
class RealSensitiveScenes(
    api: ApiClient,
    private val runtime: FaceRuntime,
    private val model: FaceFile = FaceModels.SENSITIVE,
    private val heads: Map<SensitiveCategory, SensitiveHead> = SensitiveHeads.ALL,
    private val compute: CoroutineDispatcher = Dispatchers.Default,
) : SensitiveScenes {
    override val supported = true
    override val downloadBytes: Long get() = FaceModels.downloadBytes(runtime.archive, listOf(model))

    private val installer = FaceInstaller(api, runtime, listOf(model))
    private val lane = Mutex()
    private var net: ImageNet? = null
    /** Fermeture demandée pendant une analyse : le modèle est libéré à la fin de celle-ci. */
    @Volatile private var closing = false

    override suspend fun prepare(onProgress: (Long, Long) -> Unit) {
        onLane { open(onProgress) }
    }

    override suspend fun flagged(argb: IntArray, wanted: Set<SensitiveCategory>): Set<SensitiveCategory> =
        onLane { SensitiveScoring.flagged(open().embed(SensitiveScoring.tensor(argb)), heads, wanted) }

    override fun close() {
        closing = true
        if (lane.tryLock()) try { drop() } finally { lane.unlock() }
    }

    private suspend fun <T> onLane(block: suspend () -> T): T = lane.withLock {
        closing = false
        try {
            withContext(compute) { block() }
        } finally {
            if (closing) drop()
        }
    }

    private suspend fun open(onProgress: (Long, Long) -> Unit = { _, _ -> }): ImageNet =
        net ?: run {
            installer.ensure(onProgress)
            runtime.openImage(runtime.files.pathOf(model.name)).also { net = it }
        }

    private fun drop() {
        net?.close()
        net = null
    }
}
