package app.laststream.ui.shell

import coil3.ComponentRegistry
import coil3.svg.SvgDecoder

internal actual fun ComponentRegistry.Builder.addPlatformImageDecoders() {
    add(SvgDecoder.Factory())
}
