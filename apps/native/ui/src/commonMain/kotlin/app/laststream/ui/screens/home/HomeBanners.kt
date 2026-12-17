package app.laststream.ui.screens.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.repo.Settings
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Niveau d'une annonce publique (parité `apps/web/src/ui/announcement-banner.ts`). */
enum class AnnouncementLevel { Info, Warning }

/** Annonce publique dismissible affichée en haut de l'accueil. */
@Immutable
data class HomeAnnouncement(
    val id: String,
    val title: String,
    val message: String,
    val level: AnnouncementLevel = AnnouncementLevel.Info,
)

/** Notification de mise à jour disponible (parité `apps/web/src/ui/update-banner.ts`). */
@Immutable
data class AppUpdateNotice(
    val version: String,
    val notes: String = "",
    val sizeLabel: String = "",
    val downloadUrl: String? = null,
)

/**
 * Persistance et sélection pure des bandeaux d'annonce et de mise à jour (max 50 annonces fermées mémorisées,
 * report / « Plus tard » par version pour la mise à jour).
 */
class HomeBannerStore(private val settings: Settings) {
    fun readDismissedAnnouncements(): List<String> {
        val raw = settings.get(DISMISSED_KEY) ?: return emptyList()
        return runCatching {
            Json.parseToJsonElement(raw).jsonArray
                .mapNotNull { it.jsonPrimitive.contentOrNull }
                .filter { it.isNotBlank() }
                .takeLast(MAX_DISMISSED)
        }.getOrDefault(emptyList())
    }

    fun dismissAnnouncement(id: String) {
        if (id.isBlank()) return
        val next = (readDismissedAnnouncements().filterNot { it == id } + id).takeLast(MAX_DISMISSED)
        settings.set(DISMISSED_KEY, buildJsonArray { next.forEach { add(JsonPrimitive(it)) } }.toString())
    }

    fun pickAnnouncement(announcements: List<HomeAnnouncement>): HomeAnnouncement? {
        val closed = readDismissedAnnouncements().toSet()
        return announcements.firstOrNull { it.id.isNotBlank() && it.id !in closed }
    }

    fun readSnoozedVersion(): String? = settings.get(SNOOZED_UPDATE_KEY)?.takeIf { it.isNotBlank() }

    fun snoozeUpdate(version: String) {
        if (version.isNotBlank()) settings.set(SNOOZED_UPDATE_KEY, version)
    }

    fun activeUpdate(notice: AppUpdateNotice?): AppUpdateNotice? {
        if (notice == null || notice.version.isBlank()) return null
        return if (readSnoozedVersion() == notice.version) null else notice
    }

    fun readStoredAnnouncements(): List<HomeAnnouncement> {
        val raw = settings.get(ANNOUNCEMENTS_KEY) ?: return emptyList()
        return runCatching {
            (Json.parseToJsonElement(raw) as? JsonArray)
                ?.mapNotNull { decodeAnnouncement(it.jsonObject) }
                .orEmpty()
        }.getOrDefault(emptyList())
    }

    fun readStoredUpdate(): AppUpdateNotice? {
        val raw = settings.get(UPDATE_NOTICE_KEY) ?: return null
        return runCatching { decodeUpdate(Json.parseToJsonElement(raw).jsonObject) }.getOrNull()
    }

    companion object {
        const val DISMISSED_KEY = "ls.announcements.dismissed"
        const val SNOOZED_UPDATE_KEY = "ls.update.snoozed"
        const val ANNOUNCEMENTS_KEY = "ls.announcements.feed"
        const val UPDATE_NOTICE_KEY = "ls.update.available"
        const val MAX_DISMISSED = 50

        fun encodeAnnouncements(list: List<HomeAnnouncement>): String = buildJsonArray {
            list.forEach { a ->
                add(
                    buildJsonObject {
                        put("id", JsonPrimitive(a.id))
                        put("title", JsonPrimitive(a.title))
                        put("message", JsonPrimitive(a.message))
                        put("level", JsonPrimitive(a.level.name))
                    },
                )
            }
        }.toString()

        fun encodeUpdate(u: AppUpdateNotice): String = buildJsonObject {
            put("version", JsonPrimitive(u.version))
            put("notes", JsonPrimitive(u.notes))
            put("sizeLabel", JsonPrimitive(u.sizeLabel))
            u.downloadUrl?.let { put("downloadUrl", JsonPrimitive(it)) }
        }.toString()

        private fun decodeAnnouncement(obj: JsonObject): HomeAnnouncement? {
            val id = obj["id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
            val title = obj["title"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val message = obj["message"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val levelName = obj["level"]?.jsonPrimitive?.contentOrNull
            val level = AnnouncementLevel.entries.firstOrNull { it.name == levelName } ?: AnnouncementLevel.Info
            return HomeAnnouncement(id = id, title = title, message = message, level = level)
        }

        private fun decodeUpdate(obj: JsonObject): AppUpdateNotice? {
            val version = obj["version"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
            val notes = obj["notes"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val sizeLabel = obj["sizeLabel"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val url = obj["downloadUrl"]?.jsonPrimitive?.contentOrNull
            return AppUpdateNotice(version = version, notes = notes, sizeLabel = sizeLabel, downloadUrl = url)
        }
    }
}

private fun announcementBadgeLabel(isWarning: Boolean, en: Boolean): String = when {
    isWarning && en -> "Warning"
    isWarning -> "Attention"
    else -> "Information"
}

/** Bandeau d'annonce publique dismissible (Information / Attention). */
@Composable
fun AnnouncementBanner(
    announcement: HomeAnnouncement,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val en = Strings.current.code == "en"
    val isWarning = announcement.level == AnnouncementLevel.Warning
    val accent = if (isWarning) Color(0xFFF5A623) else colors.accent
    val shape = RoundedCornerShape(14.dp)
    val closeLabel = if (en) "Dismiss announcement" else "Fermer l’annonce"

    Row(
        modifier
            .fillMaxWidth()
            .padding(horizontal = metrics.gutter)
            .clip(shape)
            .background(accent.copy(alpha = 0.14f))
            .border(1.dp, accent.copy(alpha = 0.45f), shape)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(announcementBadgeLabel(isWarning, en), style = type.eyebrow, color = accent, uppercase = true)
            if (announcement.title.isNotBlank()) {
                LsText(announcement.title, style = type.body15.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 2)
            }
            if (announcement.message.isNotBlank()) {
                LsText(announcement.message, style = type.bodySmall, color = colors.soft, maxLines = 3)
            }
        }
        LsRoundButton(icon = LsIcons.Close, onClick = onDismiss, contentDescription = closeLabel, size = 38.dp)
    }
}

/** Bandeau de notification de mise à jour disponible avec actions « Mettre à jour » et « Plus tard ». */
@Composable
fun UpdateBanner(
    notice: AppUpdateNotice,
    onUpdate: () -> Unit,
    onLater: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val en = Strings.current.code == "en"
    val shape = RoundedCornerShape(14.dp)
    val subText = listOf(notice.sizeLabel, notice.notes).filter { it.isNotBlank() }.joinToString(" · ")

    Row(
        modifier
            .fillMaxWidth()
            .padding(horizontal = metrics.gutter)
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.accent.copy(alpha = 0.5f), shape)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(
                if (en) "Update available (v${notice.version})" else "Mise à jour disponible (v${notice.version})",
                style = type.body15.copy(fontWeight = FontWeight.Bold),
                color = colors.text,
                maxLines = 1,
            )
            if (subText.isNotBlank()) {
                LsText(subText, style = type.cardMeta, color = colors.muted, maxLines = 2)
            }
        }
        LsButton(
            if (en) "Update" else "Mettre à jour",
            onUpdate,
            kind = LsButtonKind.Primary,
            size = LsButtonSize.Small,
        )
        LsButton(
            if (en) "Later" else "Plus tard",
            onLater,
            kind = LsButtonKind.Ghost,
            size = LsButtonSize.Small,
        )
    }
}

/** Conteneur combiné des bandeaux actifs en haut de l'accueil (n'occupe aucun espace si aucun bandeau actif). */
@Composable
fun HomeBannersSlot(
    announcement: HomeAnnouncement?,
    updateNotice: AppUpdateNotice?,
    onDismissAnnouncement: (String) -> Unit,
    onSnoozeUpdate: (String) -> Unit,
    onInstallUpdate: (AppUpdateNotice) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    if (announcement == null && updateNotice == null) return
    val uri = LocalUriHandler.current
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        announcement?.let { a ->
            AnnouncementBanner(a, onDismiss = { onDismissAnnouncement(a.id) })
        }
        updateNotice?.let { u ->
            UpdateBanner(
                notice = u,
                onUpdate = {
                    u.downloadUrl?.takeIf { it.isNotBlank() }?.let { url -> runCatching { uri.openUri(url) } }
                    onInstallUpdate(u)
                },
                onLater = { onSnoozeUpdate(u.version) },
            )
        }
    }
}
