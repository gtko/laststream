package app.laststream.core.data

/**
 * Fichiers téléchargés au premier usage de « Qui est à l'écran ? », dans le cache de l'app (jamais dans l'APK ni dans le
 * paquet de bureau) : chaque fichier a une adresse figée (révision Hugging Face, version Maven), sa taille et son empreinte
 * SHA-256, vérifiées avant usage.
 */
data class FaceFile(
    val name: String,
    val url: String,
    val bytes: Long,
    val sha256: String,
    /** Octets à télécharger quand le fichier est servi compressé (gzip) ; 0 : servi tel quel. */
    val gzipped: Long = 0,
) {
    val download: Long get() = if (gzipped > 0) gzipped else bytes
}

/**
 * Fichier natif d'ONNX Runtime à extraire de l'archive officielle (Maven Central) : [entry] dans l'archive, [name] sur
 * l'appareil, [packed] octets compressés à télécharger.
 */
data class NativeEntry(val entry: String, val name: String, val bytes: Long, val packed: Long, val sha256: String)

/** Archive officielle d'ONNX Runtime et fichiers natifs de cette plateforme. */
data class NativeArchive(val url: String, val entries: List<NativeEntry>)

object FaceModels {
    /** Version d'ONNX Runtime : celle de `gradle/libs.versions.toml` (vérifié par un test), classes et fichiers natifs assortis. */
    const val ORT_VERSION = "1.32.0"

    private const val HF = "https://huggingface.co/opencv"

    /** YuNet (OpenCV Zoo, licence MIT) : visages et 5 repères ; 640 × 640, 0,2 Mo. */
    val DETECTOR = FaceFile(
        "face_detection_yunet_2023mar.onnx",
        "$HF/face_detection_yunet/resolve/3cc26e7f1014a5ee5d74a42acee58bafc9d0a310/face_detection_yunet_2023mar.onnx",
        232_589L,
        "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    )

    /**
     * SFace int8 (OpenCV Zoo, licence Apache-2.0) : le même fichier que le web (apps/web/src/faces/models, empreinte
     * identique), empreintes de 128 valeurs sur un visage aligné de 112 × 112.
     */
    val RECOGNIZER = FaceFile(
        "face_recognition_sface_2021dec_int8.onnx",
        "$HF/face_recognition_sface/resolve/3d7082438a6e4551e840c9b2bb60b71e8da4b524/face_recognition_sface_2021dec_int8.onnx",
        9_896_933L,
        "2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a",
    )

    val MODELS = listOf(DETECTOR, RECOGNIZER)

    /**
     * DINOv2-small int8 (onnx-community/dinov2-small, Apache-2.0) : empreinte d'une tête de personnage dessiné ou
     * numérique ; même fichier et même révision que le web (apps/web/src/faces/charModel.ts, DINO_URL).
     */
    val CHAR_EMBEDDER = FaceFile(
        "dinov2_small_int8.onnx",
        "https://huggingface.co/onnx-community/dinov2-small/resolve/8b1f705a3a7f6f062f6bdd21986c1583d3ef105d/onnx/model_quantized.onnx",
        24_446_700L,
        "c179f8f7f592449c4c1bca4cd124a7538021428c5ffb89afde9503935b197efb",
    )

    /** Détecteur de têtes humaines et dessinées (deepghs/anime_head_detection v2.0 n, MIT) : celui du web (HEADS_URL). */
    val CHAR_HEADS = FaceFile(
        "anime_head_detect_v2.0_n.onnx",
        "https://huggingface.co/deepghs/anime_head_detection/resolve/06604feee81983792a57c21081e539c0ae229833/head_detect_v2.0_n_yv11/model.onnx",
        10_481_375L,
        "687139561504725ba838b3913a90e2c515d412e6edc3a14e2fac1907dfa4ff7d",
    )

    /** Modèles des personnages (environ 35 Mo), téléchargés seulement au premier personnage cherché. */
    val CHAR_MODELS = listOf(CHAR_EMBEDDER, CHAR_HEADS)

    /**
     * TinyCLIP-ViT-40M-32 (Microsoft, licence MIT), encodeur d'image int8 : scènes sensibles. Même fichier que le web
     * (apps/web/src/sensitive/model.ts), pris à sa source, la release `models-sensitive-v1` du dépôt.
     */
    val SENSITIVE = FaceFile(
        "tinyclip40-vision-int8.onnx",
        "https://github.com/gtko/laststream/releases/download/models-sensitive-v1/tinyclip40-vision-int8.onnx.gz",
        45_060_695L,
        "dc2fdac7dc812af86cdb70be880c92223f6647189ad9bf2cbe73390e17ccb0cf",
        gzipped = 30_914_851L,
    )

    private const val MAVEN = "https://repo1.maven.org/maven2/com/microsoft/onnxruntime"

    /** Archive Java d'ONNX Runtime (bureau) et ses fichiers natifs pour [platform] (`linux-x64`, `win-x64`…), null si absente. */
    fun desktopArchive(platform: String): NativeArchive? {
        val url = "$MAVEN/onnxruntime/$ORT_VERSION/onnxruntime-$ORT_VERSION.jar"
        val dir = "ai/onnxruntime/native/$platform/"
        val entries = when (platform) {
            "linux-x64" -> listOf(
                NativeEntry(dir + "libonnxruntime.so", "libonnxruntime.so", 34_824_680, 12_803_495, "83171e1fd222ba2a65d795720f345a5391bbe352f78f2390c2ac3afd75020b67"),
                NativeEntry(dir + "libonnxruntime4j_jni.so", "libonnxruntime4j_jni.so", 96_544, 29_666, "d97f964d382455f55edd25372526e0bb472401839422646259451134d7f6e9e8"),
            )
            "linux-aarch64" -> listOf(
                NativeEntry(dir + "libonnxruntime.so", "libonnxruntime.so", 27_165_936, 10_607_209, "3400315ed43a9aecf10322859374fba13679836111ea2f29ede0995d63422482"),
                NativeEntry(dir + "libonnxruntime4j_jni.so", "libonnxruntime4j_jni.so", 198_792, 30_120, "dcab56f20ada0c5903294198a1b2c499f9cdbcd2fb9c5afcadebc60efe6a6242"),
            )
            "win-x64" -> listOf(
                NativeEntry(dir + "onnxruntime.dll", "onnxruntime.dll", 20_602_168, 7_019_381, "10b98ae735916c7feafc6ffa72890c2d2f355addb7fb3746ff6c24de0a9d210e"),
                NativeEntry(dir + "onnxruntime4j_jni.dll", "onnxruntime4j_jni.dll", 100_152, 40_331, "8b2f5cabb70983eb1e66d1faf7659c16b9d5a8d55c1bf3f095cb377927d8dbb9"),
                NativeEntry(dir + "onnxruntime_providers_shared.dll", "onnxruntime_providers_shared.dll", 21_856, 12_369, "b8b0f0a6f556f1e8b836044356992dd5644b0ab59ed903d7fd7d4957a80a3fa9"),
            )
            "osx-aarch64" -> listOf(
                NativeEntry(dir + "libonnxruntime.dylib", "libonnxruntime.dylib", 47_589_736, 13_159_165, "3fe65a811c0df6c9d5e19d169b50944488d83084713ea6584c0e022d32b8297d"),
                NativeEntry(dir + "libonnxruntime4j_jni.dylib", "libonnxruntime4j_jni.dylib", 106_136, 24_789, "de631e7454b0ed93c200d7956a9348104dc368110789dd85d224017b0be4910c"),
            )
            else -> return null
        }
        return NativeArchive(url, entries)
    }

    /**
     * Archive Android d'ONNX Runtime : seul `libonnxruntime.so` (26 à 36 Mo) est téléchargé ; la petite bibliothèque JNI
     * (0,1 Mo) reste dans l'APK, où le chargeur d'ONNX Runtime la trouve (voir FaceRuntime.android.kt).
     */
    fun androidArchive(abi: String): NativeArchive? {
        val url = "$MAVEN/onnxruntime-android/$ORT_VERSION/onnxruntime-android-$ORT_VERSION.aar"
        val entry = when (abi) {
            "arm64-v8a" -> NativeEntry("jni/arm64-v8a/libonnxruntime.so", "libonnxruntime.so", 36_307_784, 13_739_663, "cdb41e8b7d0e3cb5e000c705e9904979c3b11de6e4614d2e4398e04ae8dcb1bb")
            "armeabi-v7a" -> NativeEntry("jni/armeabi-v7a/libonnxruntime.so", "libonnxruntime.so", 25_791_836, 12_461_538, "082422326f55cf41b97818a319175489cff44aadbc745d629ad30098079c8b55")
            else -> return null
        }
        return NativeArchive(url, listOf(entry))
    }

    /** Plateforme ONNX Runtime du bureau d'après `os.name` / `os.arch`, null si ONNX Runtime ne la fournit pas. */
    fun desktopPlatform(osName: String, osArch: String): String? {
        val os = osName.lowercase()
        val arch = osArch.lowercase()
        val a = when {
            arch.startsWith("amd64") || arch.startsWith("x86_64") -> "x64"
            arch.startsWith("aarch64") || arch.startsWith("arm64") -> "aarch64"
            else -> return null
        }
        val p = when {
            os.contains("win") -> "win-$a"
            os.contains("mac") || os.contains("darwin") -> "osx-$a"
            os.contains("nux") -> "linux-$a"
            else -> return null
        }
        return p.takeIf { desktopArchive(it) != null }
    }

    /**
     * ABI du processus Android d'après le dossier de ses bibliothèques natives (`…/lib/arm64`, `…/lib/arm`) : celle de la
     * bibliothèque JNI d'ONNX Runtime posée dans l'APK. Null pour une autre (x86 : l'APK n'en a pas).
     */
    fun androidAbi(nativeLibraryDir: String): String? = when (nativeLibraryDir.trimEnd('/').substringAfterLast('/')) {
        "arm64", "arm64-v8a" -> "arm64-v8a"
        "arm", "armeabi-v7a" -> "armeabi-v7a"
        else -> null
    }

    /** Octets à télécharger au premier usage : modèles et fichiers natifs compressés. */
    fun downloadBytes(archive: NativeArchive?, models: List<FaceFile> = MODELS): Long = models.sumOf { it.download } + (archive?.entries?.sumOf { it.packed } ?: 0L)
}
