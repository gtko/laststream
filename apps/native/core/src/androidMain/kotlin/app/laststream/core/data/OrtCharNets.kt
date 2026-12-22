package app.laststream.core.data

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtLoggingLevel
import ai.onnxruntime.OrtSession
import java.nio.FloatBuffer

/**
 * DINOv2-small et le détecteur de têtes dans ONNX Runtime (même code que la version bureau, OrtCharNets.kt de desktopMain) :
 * première sortie de chaque modèle et ses dimensions. Deux fils de calcul au plus : la lecture garde le reste du processeur.
 */
internal class OrtCharNets(dino: String, heads: String) : CharNets {
    private val env = OrtEnvironment.getEnvironment(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR).apply { runCatching { setTelemetry(false) } }
    private val options = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(2)
        setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
        setSessionLogLevel(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR)
    }
    private val embedder = env.createSession(dino, options)
    private val detector = env.createSession(heads, options)

    override fun embed(input: FloatArray): NetOutput = run(embedder, input, EMB_SIZE)

    override fun heads(input: FloatArray): NetOutput = run(detector, input, HEAD_SIZE)

    private fun run(session: OrtSession, data: FloatArray, size: Long): NetOutput =
        OnnxTensor.createTensor(env, FloatBuffer.wrap(data), longArrayOf(1, 3, size, size)).use { tensor ->
            session.run(mapOf(session.inputNames.first() to tensor)).use { result ->
                val out = result.get(0) as OnnxTensor
                val buf = out.floatBuffer
                NetOutput(FloatArray(buf.remaining()).also { buf.get(it) }, out.info.shape.map { it.toInt() })
            }
        }

    override fun close() {
        embedder.close()
        detector.close()
        options.close()
    }

    private companion object {
        const val EMB_SIZE = 224L
        const val HEAD_SIZE = 640L
    }
}
