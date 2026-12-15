package app.laststream.arch

/** Zones « cœur pur » (Functional Core, Imperative Shell) : logique sans effet de bord, testable par propriétés. */
object PureCore {
    private const val C = "apps/native/core/src/commonMain/kotlin/app/laststream/core/"
    private const val PD = "apps/native/player/src/desktopMain/kotlin/app/laststream/player/mpv/"
    private const val PA = "apps/native/player/src/androidMain/kotlin/app/laststream/player/mpv/"
    private const val U = "apps/native/ui/src/commonMain/kotlin/app/laststream/ui/screens/"

    /** Dossiers entiers (préfixes) et fichiers du cœur. */
    val ZONES = listOf(
        "${C}model/", "${C}repo/", "${C}tmdb/", "${C}sources/", "${C}i18n/",
        "${C}api/Dtos.kt", "${C}api/JsonExt.kt", "${C}data/ProfileMapper.kt",
        "${PD}MpvOptions.kt", "${PD}TrackSelection.kt", "${PD}MpvState.kt",
        "${PA}TrackPicker.kt", "${PA}MpvConfig.kt", "${PA}SubFonts.kt",
        "${U}player/PlayerRemote.kt", "${U}player/SourceChoice.kt", "${U}detail/EndTime.kt",
    )

    fun contains(src: Source) = !src.isTest && ZONES.any { src.path == it || (it.endsWith("/") && src.path.startsWith(it)) }

    val files: List<Source> get() = Sources.main.filter(::contains)
}
