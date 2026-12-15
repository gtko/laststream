package app.laststream.player

import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.orNull

/** Graine fixe : un test de propriétés rejoue toujours les mêmes cas (CI déterministe), en nombre suffisant. */
val PROPS = PropTestConfig(seed = 20261215L, iterations = 300)

/** Codes de langue tels que les conteneurs les écrivent (639-1, 639-2/B, 639-2/T, régionaux, inconnus). */
val LANGS = listOf("fr", "fre", "fra", "FR", "fr-CA", "en", "eng", "de", "ger", "deu", "ja", "jpn", "es", "tlh", "und", "")

/** Piste quelconque (audio, sous-titres ou vidéo), id dans 1..30. */
val ARB_TRACK = arbitrary {
    Track(
        id = Arb.int(1..30).bind(),
        kind = Arb.element(TrackKind.entries).bind(),
        title = Arb.element(listOf("VFF", "Forced", "SDH", "Commentaire", "Full", "")).orNull().bind(),
        language = Arb.element(LANGS).orNull().bind(),
        default = Arb.boolean().bind(),
        forced = Arb.boolean().bind(),
    )
}
