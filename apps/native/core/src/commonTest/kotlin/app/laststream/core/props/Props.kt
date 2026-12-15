package app.laststream.core.props

import io.kotest.property.PropTestConfig

/** Graine fixe : un test de propriétés rejoue toujours les mêmes cas (CI déterministe), en nombre suffisant. */
val PROPS = PropTestConfig(seed = 20261215L, iterations = 300)
