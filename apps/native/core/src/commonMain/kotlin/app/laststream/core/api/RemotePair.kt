package app.laststream.core.api

import io.ktor.http.HttpMethod
import kotlinx.serialization.json.JsonObject

/** POST `/remote/pair` : ouvre un appairage de télécommande pour cet écran, avec le compte connecté. */
suspend fun ApiClient.remotePair(): JsonObject = party("/pair", JsonObject.serializer(), HttpMethod.Post, prefix = "/remote")
