package app.laststream.core.api

import io.ktor.client.engine.HttpClientEngine

/** Moteur HTTP de la plateforme (OkHttp sur Android et bureau). */
expect fun defaultHttpEngine(): HttpClientEngine
