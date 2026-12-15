package app.laststream.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow

// Ébauche : remplacée par l'implémentation mpv.
private class StubEngine : PlayerEngine {
    override val state = MutableStateFlow(PlayerState())
    override val events = MutableSharedFlow<PlayerEvent>()
    override fun load(url: String, options: LoadOptions) {}
    override fun setPaused(paused: Boolean) { state.value = state.value.copy(paused = paused) }
    override fun seek(sec: Double) {}
    override fun setVolume(volume: Int) {}
    override fun setMuted(muted: Boolean) {}
    override fun setSpeed(speed: Double) {}
    override fun selectTrack(kind: TrackKind, id: Int?) {}
    override fun addExternalSubtitle(url: String, title: String?, language: String?) {}
    override fun stop() {}
    override fun release() {}
}

actual fun createPlayerEngine(): PlayerEngine = StubEngine()

@Composable
actual fun VideoSurface(engine: PlayerEngine, modifier: Modifier) {
    Box(modifier.background(Color.Black))
}
