package app.laststream.core.model

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

/** Lecture tolérante des exports de migration : un champ absent ou d'un autre type vaut null. Le modèle ne dépend pas de l'API. */
private fun JsonObject.primitive(key: String): JsonPrimitive? = this[key] as? JsonPrimitive

internal fun JsonObject.str(key: String): String? = primitive(key)?.takeIf { it.isString }?.content?.takeIf(String::isNotBlank)
internal fun JsonObject.num(key: String): Double? = primitive(key)?.takeIf { !it.isString }?.doubleOrNull
internal fun JsonObject.long(key: String): Long? = primitive(key)?.content?.let { it.toLongOrNull() ?: it.toDoubleOrNull()?.toLong() }
internal fun JsonObject.int(key: String): Int? = long(key)?.toInt()
internal fun JsonObject.bool(key: String): Boolean? = primitive(key)?.takeIf { !it.isString }?.booleanOrNull
internal fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject
internal fun JsonObject.arr(key: String): List<JsonElement> = (this[key] as? JsonArray).orEmpty()
internal fun JsonObject.objects(key: String): List<JsonObject> = arr(key).filterIsInstance<JsonObject>()
internal fun JsonObject.strings(key: String): List<String> = arr(key).mapNotNull { (it as? JsonPrimitive)?.takeIf(JsonPrimitive::isString)?.content?.takeIf(String::isNotBlank) }
