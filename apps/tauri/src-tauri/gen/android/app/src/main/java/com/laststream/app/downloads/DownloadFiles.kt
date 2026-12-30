package com.laststream.app.downloads

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest

data class StorageUsage(val used: Long, val available: Long)

class DownloadFiles(root: File) {
    private val root: File = root.canonicalFile

    init { this.root.mkdirs() }

    companion object {
        fun hash(id: String): String =
            MessageDigest.getInstance("SHA-256").digest(id.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    private fun part(id: String) = File(root, hash(id) + ".part")
    private fun bin(id: String) = File(root, hash(id) + ".bin")

    @Synchronized
    fun size(id: String): Long {
        val p = part(id)
        if (p.isFile) return p.length()
        val b = bin(id)
        return if (b.isFile) b.length() else 0L
    }

    @Synchronized
    fun write(id: String, offset: Long, bytes: ByteArray) {
        val p = part(id)
        val current = if (p.isFile) p.length() else 0L
        if (offset < 0 || offset > current) throw IOException("offset")
        RandomAccessFile(p, "rw").use { raf ->
            raf.seek(offset)
            raf.write(bytes)
        }
    }

    @Synchronized
    fun openAppend(id: String): FileOutputStream {
        val p = part(id)
        val b = bin(id)
        if (!p.isFile && b.isFile && !b.renameTo(p)) throw IOException("rename")
        return FileOutputStream(p, true)
    }

    @Synchronized
    fun truncate(id: String, len: Long) {
        val current = size(id)
        if (len < 0 || len > current) throw IOException("len")
        val p = part(id)
        if (!p.isFile) {
            val b = bin(id)
            if (!b.isFile) return
            if (!b.renameTo(p)) throw IOException("rename")
        }
        RandomAccessFile(p, "rw").use { it.setLength(len) }
    }

    @Synchronized
    fun finalize(id: String) {
        val p = part(id)
        val b = bin(id)
        if (!p.isFile) {
            if (b.isFile) return
            throw IOException("absent")
        }
        if (b.isFile && !b.delete()) throw IOException("replace")
        if (!p.renameTo(b)) throw IOException("rename")
    }

    @Synchronized
    fun remove(id: String) {
        val p = part(id)
        val b = bin(id)
        if (p.exists() && !p.delete()) throw IOException("delete")
        if (b.exists() && !b.delete()) throw IOException("delete")
    }

    @Synchronized
    fun usage(): StorageUsage {
        val used = root.listFiles()?.filter { it.isFile }?.sumOf { it.length() } ?: 0L
        return StorageUsage(used, root.usableSpace)
    }

    @Synchronized
    fun finalPath(id: String): File? {
        val b = bin(id)
        if (!b.isFile) return null
        val canonical = b.canonicalFile
        return if (canonical.path.startsWith(root.path + File.separator)) canonical else null
    }
}
