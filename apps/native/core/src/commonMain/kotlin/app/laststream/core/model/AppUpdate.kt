package app.laststream.core.model

/** Version publiée pour cet appareil. [build] : numéro comparable (versionCode Android, version du paquet de bureau). */
data class AppUpdate(val build: String, val name: String, val url: String, val sha256: String, val bytes: Long) {
    companion object {
        private val SHA = Regex("^[0-9a-f]{64}$")
        private val BUILD = Regex("^\\d{1,10}(\\.\\d{1,10}){0,3}$")

        /** Fichier d'une release du dépôt seulement, avec son empreinte ; sinon rien n'est proposé. */
        fun of(build: String, name: String, url: String, sha256: String, bytes: Long): AppUpdate? {
            val sha = sha256.trim().lowercase()
            val trusted = url.startsWith(RELEASES) && ".." !in url
            return if (trusted && SHA.matches(sha) && BUILD.matches(build) && bytes > 0) AppUpdate(build, name.ifBlank { build }, url, sha, bytes) else null
        }

        const val RELEASES = "https://github.com/gtko/laststream/releases/download/"

        /** Numéros séparés par des points, comparés un à un (`2.10` est plus récent que `2.9`). */
        fun isNewer(published: String, installed: String): Boolean {
            val a = parts(published)
            val b = parts(installed)
            for (i in 0 until maxOf(a.size, b.size)) {
                val diff = a.getOrElse(i) { 0 }.compareTo(b.getOrElse(i) { 0 })
                if (diff != 0) return diff > 0
            }
            return false
        }

        private fun parts(v: String): List<Long> = v.substringBefore('-').split('.').map { it.toLongOrNull() ?: 0 }
    }
}

/** Mise à jour de l'app, telle que montrée à l'écran. */
sealed interface AppUpdateState {
    /** À jour, pas encore vérifié, ou app mise à jour par un magasin. */
    data object None : AppUpdateState
    data class Available(val update: AppUpdate) : AppUpdateState
    data class Downloading(val update: AppUpdate, val percent: Int) : AppUpdateState
    /** L'installeur du système est ouvert : la suite se passe chez lui. */
    data class Installing(val update: AppUpdate) : AppUpdateState
    data class Failed(val update: AppUpdate) : AppUpdateState
}
