package app.laststream.android

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import app.laststream.core.data.UpdateHost
import java.io.File
import java.security.MessageDigest

/** APK de mise à jour : écrit dans le cache, puis remis à l'installeur d'Android (qui vérifie la signature de l'app). */
internal class AndroidUpdateHost(private val context: Context) : UpdateHost {
    private val file = File(context.cacheDir, "updates/laststream.apk")

    override val channel = "android"
    override val installed: String =
        PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName, 0)).toString()

    override fun begin() {
        file.parentFile?.mkdirs()
        file.writeBytes(ByteArray(0))
    }

    override fun append(bytes: ByteArray, count: Int) = file.appendBytes(bytes.copyOf(count))

    override fun sha256(): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.forEachBlock { bytes, n -> digest.update(bytes, 0, n) }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    override fun discard() {
        file.delete()
    }

    override fun launch() {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.updates", file)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }
}
