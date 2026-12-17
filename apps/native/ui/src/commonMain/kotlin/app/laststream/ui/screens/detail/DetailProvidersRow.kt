package app.laststream.ui.screens.detail

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.WatchProviderBadge
import app.laststream.core.model.WatchProvidersGroup
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsHoverTooltip
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction

internal data class ProviderGroupUi(
    val label: String,
    val badges: List<WatchProviderBadge>,
)

/** Logique pure des fournisseurs affichés sur la fiche (parité `apps/web/src/ui/providers.ts`). */
internal object DetailProvidersModel {
    private const val MAX_FLATRATE = 6
    private const val MAX_OTHER = 4

    fun groups(providers: WatchProvidersGroup?, french: Boolean): List<ProviderGroupUi> {
        if (providers == null) return emptyList()
        val seen = mutableSetOf<String>()
        val raw = listOf(
            Triple(if (french) "Disponible sur" else "Available on", providers.flatrate, MAX_FLATRATE),
            Triple(if (french) "Gratuit" else "Free", providers.free, MAX_OTHER),
            Triple(if (french) "Location" else "Rent", providers.rent, MAX_OTHER),
            Triple(if (french) "Achat" else "Buy", providers.buy, MAX_OTHER),
        )
        return raw.mapNotNull { (label, list, max) ->
            val filtered = list.filter { it.name.isNotBlank() && it.logoUrl.isNotBlank() && seen.add(it.name) }.take(max)
            if (filtered.isEmpty()) null else ProviderGroupUi(label, filtered)
        }
    }
}

/**
 * Rangée des plateformes de streaming (`.f-prov`) dans le bandeau de fiche :
 * groupes « DISPONIBLE SUR », « GRATUIT », « LOCATION », « ACHAT » avec icônes carrées 32 dp,
 * infobulle au survol = nom du fournisseur, clic ouvrant `providers.link`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DetailProvidersRow(
    providers: WatchProvidersGroup?,
    modifier: Modifier = Modifier,
) {
    val french = Strings.current.code != "en"
    val groups = DetailProvidersModel.groups(providers, french)
    if (groups.isEmpty()) return
    val uri = LocalUriHandler.current
    val link = providers?.link?.takeIf { it.isNotBlank() }
    val onOpenLink: (() -> Unit)? = link?.let { url -> { runCatching { uri.openUri(url) } } }

    FlowRow(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        for (group in groups) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                LsText(
                    group.label,
                    style = Ls.type.eyebrow.copy(fontSize = 11.sp),
                    color = Ls.colors.dim,
                    uppercase = true,
                    maxLines = 1,
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    for (badge in group.badges) {
                        ProviderBadgeIcon(badge, onOpenLink)
                    }
                }
            }
        }
    }
}

@Composable
private fun ProviderBadgeIcon(
    badge: WatchProviderBadge,
    onOpenLink: (() -> Unit)?,
) {
    val colors = Ls.colors
    val interaction = rememberLsInteraction()
    val shape = RoundedCornerShape(8.dp)
    Box(
        Modifier
            .size(32.dp)
            .clip(shape)
            .border(1.dp, colors.ink.copy(alpha = 0.16f), shape)
            .lsClickable(
                interaction = interaction,
                onClick = { onOpenLink?.invoke() },
                enabled = onOpenLink != null,
                label = badge.name,
            ),
    ) {
        LsImage(badge.logoUrl, badge.name, Modifier.matchParentSize())
        LsHoverTooltip(interaction.state.hoverVisible, badge.name)
    }
}
