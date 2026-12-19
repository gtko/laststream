package app.laststream.core.demo

import app.laststream.core.model.Trailer

/**
 * Bandes-annonces du mode démo : films libres de la Blender Foundation. Big Buck Bunny et Sintel ont un fichier direct
 * (lecteur de l'app, aperçu en fond) ; les autres passent par YouTube (app ou site officiel).
 */
object DemoTrailers {
    private val byId = mapOf(
        "10378" to listOf(Trailer("aqz-KE-bpKQ", vo = true, name = "Big Buck Bunny", directUrl = "https://download.blender.org/peach/trailer/trailer_480p.mov")),
        "45745" to listOf(Trailer("eRsGyueVLvQ", vo = true, name = "Sintel", directUrl = "https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4")),
        "133701" to listOf(Trailer("R6MlUcmOul8", vo = true, name = "Tears of Steel")),
        "457" to listOf(Trailer("TLkA0RELQ1g", vo = true, name = "Elephants Dream")),
        "361379" to listOf(Trailer("Y-rmzh0PI3c", vo = true, name = "Cosmos Laundromat")),
    )

    fun of(id: String): List<Trailer> = byId[id].orEmpty()
}
