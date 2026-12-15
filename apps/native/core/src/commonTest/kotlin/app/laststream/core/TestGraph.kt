package app.laststream.core

import app.laststream.core.repo.Settings
import app.laststream.core.settings.InMemorySettings

/** Graphe réel sur le faux serveur, interface en français, horloge figée. */
fun testGraph(
    server: FakeServer,
    settings: Settings = InMemorySettings(mapOf("laststream.uiLang" to "fr")),
    clock: () -> Long = { Fixtures.NOW },
): RealAppGraph = RealAppGraph(server.engine, settings, Fixtures.BASE, "Test TV", clock)
