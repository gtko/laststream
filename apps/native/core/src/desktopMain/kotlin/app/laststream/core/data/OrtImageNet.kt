package app.laststream.core.data

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtLoggingLevel
import ai.onnxruntime.OrtSession
import java.nio.FloatBuffer

/** Encodeur d'image dans ONNX Runtime (même code sur bureau et Android) : deux fils de calcul, télémétrie coupée. */
internal class OrtImageNet(path: String) : ImageNet {
    private val env = OrtEnvironment.getEnvironment(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR).apply { runCatching { setTelemetry(false) } }
    private val options = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(2)
        setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
        setSessionLogLevel(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR)
    }
    private val session = env.createSession(path, options)

    override fun embed(input: FloatArray): FloatArray =
        OnnxTensor.createTensor(env, FloatBuffer.wrap(input), longArrayOf(1, 3, SIZE, SIZE)).use { tensor ->
            session.run(mapOf(session.inputNames.first() to tensor)).use { result ->
                val buf = (result.first().value as OnnxTensor).floatBuffer
                FloatArray(buf.remaining()).also { buf.get(it) }
            }
        }

    override fun close() {
        session.close()
        options.close()
    }

    private companion object {
        const val SIZE = 224L
    }
}
