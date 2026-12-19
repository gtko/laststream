package app.laststream.core.data

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtLoggingLevel
import ai.onnxruntime.OrtSession
import java.nio.FloatBuffer

/**
 * YuNet et SFace dans ONNX Runtime (mêmes appels que la version bureau, OrtFaceNets.kt de desktopMain). Deux fils de calcul
 * au plus : la lecture garde le reste du processeur.
 */
internal class OrtFaceNets(detector: String, recognizer: String) : FaceNets {
    // Rien ne part de l'appareil : télémétrie d'ONNX Runtime coupée (voir aussi le manifeste Android).
    private val env = OrtEnvironment.getEnvironment(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR).apply { runCatching { setTelemetry(false) } }
    private val options = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(2)
        setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
        setSessionLogLevel(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR)
    }
    private val det = env.createSession(detector, options)
    private val rec = env.createSession(recognizer, options)

    override fun detect(input: FloatArray): Map<String, FloatArray> = run(det, input, DETECT_SIZE)

    override fun embed(input: FloatArray): FloatArray = run(rec, input, EMBED_SIZE).values.first()

    private fun run(session: OrtSession, data: FloatArray, size: Long): Map<String, FloatArray> =
        OnnxTensor.createTensor(env, FloatBuffer.wrap(data), longArrayOf(1, 3, size, size)).use { tensor ->
            session.run(mapOf(session.inputNames.first() to tensor)).use { result ->
                result.associate { (name, value) ->
                    val buf = (value as OnnxTensor).floatBuffer
                    name to FloatArray(buf.remaining()).also { buf.get(it) }
                }
            }
        }

    override fun close() {
        det.close()
        rec.close()
        options.close()
    }

    private companion object {
        const val DETECT_SIZE = 640L
        const val EMBED_SIZE = 112L
    }
}
