package app.laststream.ui.screens.social

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Friend
import app.laststream.core.model.PresenceStatus
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsAvatar
import app.laststream.ui.design.LsAvatarSpec
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.RingStyle
import app.laststream.ui.design.isBack
import app.laststream.ui.design.resolveAvatarSpec
import app.laststream.ui.design.ring
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.auth.QrImage
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey

/** Couleurs des pastilles de présence (social.css `.ss-pdot`). */
fun presenceColor(status: PresenceStatus): Color = when (status) {
    PresenceStatus.Online -> Color(0xFF3DDC84)
    PresenceStatus.Away -> Color(0xFFF5B942)
    PresenceStatus.Dnd -> Color(0xFFFF4D5E)
    PresenceStatus.Offline -> Color(0xFF6F6A7D)
}

/** Visuel résolu d'un avatar d'ami : image distante/SVG (dont DiceBear), héros vectoriel, icône/emoji ou initiale. */
sealed interface AvatarVisual {
    data class Image(val url: String) : AvatarVisual
    data class Hero(val family: String, val seed: String) : AvatarVisual
    data class Glyph(val text: String) : AvatarVisual
    data class Initial(val letter: String) : AvatarVisual
}

/** Initiale propre de repli d'un nom (« ? » si vide). */
fun avatarInitial(name: String): String = name.trim().take(1).uppercase().ifEmpty { "?" }

/** Choisit le rendu d'un avatar : URL http(s)/DiceBear, héros `hero:`, glyphe court, sinon initiale sur couleur. */
fun avatarVisual(name: String, avatar: String?): AvatarVisual = when (val spec = resolveAvatarSpec(name, avatar)) {
    is LsAvatarSpec.Remote -> AvatarVisual.Image(spec.url)
    is LsAvatarSpec.Hero -> AvatarVisual.Hero(spec.family, spec.seed)
    is LsAvatarSpec.Glyph -> AvatarVisual.Glyph(spec.text)
    is LsAvatarSpec.Initial -> AvatarVisual.Initial(spec.letter)
}

/** Bouton Retour des écrans sociaux. */
@Composable
fun SocialBackButton(onBack: () -> Unit, modifier: Modifier = Modifier) {
    LsRoundButton(LsIcons.Back, onBack, Strings.current.back, modifier)
}

/** Intercepte Escape / Back avant un champ de saisie pour revenir proprement à l'écran précédent. */
fun Modifier.onSocialBack(onBack: () -> Boolean): Modifier = onPreviewKeyEvent { e ->
    if (e.type == KeyEventType.KeyDown && e.isBack()) onBack() else false
}

/** Avatar rond d'un ami (`.ss-av`) avec image/SVG/héros/glyphe ou initiale de repli, pastille de présence et anneau accent. */
@Composable
fun FriendAvatar(
    name: String,
    color: String,
    size: Dp,
    modifier: Modifier = Modifier,
    status: PresenceStatus? = null,
    live: Boolean = false,
    avatar: String? = null,
) {
    val colors = LocalLsColors.current
    val bg = hexColor(color)
    Box(modifier.size(size)) {
        val ring = if (live) Modifier.border(3.dp, colors.accent, CircleShape) else Modifier
        LsAvatar(name, bg, ring, size = size, round = true, avatarUrl = avatar)
        if (status != null) {
            val dot = (size * 0.25f).coerceIn(13.dp, 18.dp)
            Box(
                Modifier.align(Alignment.BottomEnd).offset(3.dp, 3.dp).size(dot).clip(CircleShape)
                    .background(colors.surface).padding(3.dp).clip(CircleShape).background(presenceColor(status)),
            )
        }
    }
}

/** Titre de section (`.row-title`) avec un lien ou un bouton à droite. */
@Composable
fun SectionHead(text: String, modifier: Modifier = Modifier, trailing: (@Composable RowScope.() -> Unit)? = null) {
    val type = LocalLsType.current
    Row(modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(text, Modifier.weight(1f), style = type.rowTitle, maxLines = 1)
        trailing?.invoke(this)
    }
}

/** Encadré d'information (`.ens-card` / `.ens-note`) : liste vide, panne. */
@Composable
fun SocialNote(text: String, modifier: Modifier = Modifier, title: String? = null, content: (@Composable () -> Unit)? = null) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(16.dp)
    Column(
        modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (title != null) LsText(title, style = type.cardTitle.copy(fontFamily = type.title, fontSize = 16.sp))
        LsText(text, style = type.bodySmall.copy(fontSize = 14.sp), color = colors.dim)
        content?.invoke()
    }
}

/**
 * Tuile d'un ami (`.ensh-friend`) : 140 dp (TV 156), avatar 64 (TV 72) et pastille, nom, ce qu'il regarde en accent.
 */
@Composable
fun FriendTile(friend: Friend, sub: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val live = friend.isWatching
    FocusableCard(onClick, modifier.width(if (metrics.isTv) 156.dp else 140.dp), contentDescription = friend.displayName) {
        Column(
            Modifier.fillMaxWidth().cardMedia(16.dp).background(if (active) colors.surface2 else colors.surface)
                .border(1.dp, colors.line, RoundedCornerShape(16.dp)).padding(horizontal = 10.dp, vertical = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FriendAvatar(friend.displayName, friend.avatarColor, if (metrics.isTv) 72.dp else 64.dp, status = friend.status, live = live, avatar = friend.avatar)
            LsText(friend.displayName, style = type.cardTitle.copy(fontSize = 16.sp), maxLines = 1, align = TextAlign.Center)
            LsText(sub, style = type.cardMeta, color = if (live) colors.accent else colors.dim, maxLines = 1, align = TextAlign.Center)
        }
    }
}

/** Contour en pointillés (`border: 2px dashed`). */
fun Modifier.dashedBorder(color: Color, radius: Dp): Modifier = drawBehind {
    val w = 2.dp.toPx()
    drawRoundRect(
        color,
        topLeft = androidx.compose.ui.geometry.Offset(w / 2, w / 2),
        size = androidx.compose.ui.geometry.Size(size.width - w, size.height - w),
        cornerRadius = CornerRadius(radius.toPx()),
        style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))),
    )
}

/**
 * Grande tuile d'action (`.ensh-big`) : 220 × 220 dp (TV 240 × 260), pointillés, pastille ronde de 64 dp (accent ou
 * neutre), titre et sous-titre.
 */
@Composable
fun ActionTile(icon: ImageVector, title: String, hint: String, onClick: () -> Unit, modifier: Modifier = Modifier, accent: Boolean = true) {
    val metrics = LocalLsMetrics.current
    val w = if (metrics.isTv) 240.dp else 220.dp
    val minH = if (metrics.isTv) 260.dp else 220.dp
    FocusableCard(onClick, modifier.width(w), contentDescription = title) {
        ActionTileBody(icon, title, hint, accent, active, Modifier.width(w).heightIn(min = minH).cardMedia(16.dp))
    }
}

@Composable
private fun ActionTileBody(icon: ImageVector, title: String, hint: String, accent: Boolean, active: Boolean, modifier: Modifier) {
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val bg = if (active) colors.surface2 else colors.surface
    val line = if (active) colors.accent else colors.line2
    val dot = if (accent) colors.accent else colors.surface2
    val ink = if (accent) colors.onAccent else colors.textHi
    val titleSize = if (metrics.isTv) 21.sp else 19.sp
    Column(
        modifier.background(bg).dashedBorder(line, 16.dp).padding(horizontal = 18.dp, vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
    ) {
        Box(Modifier.size(64.dp).clip(CircleShape).background(dot), contentAlignment = Alignment.Center) { LsIcon(icon, tint = ink, size = 28.dp) }
        LsText(title, style = type.cardTitle.copy(fontSize = titleSize), color = colors.textHi, align = TextAlign.Center)
        LsText(hint, style = type.cardMeta.copy(fontSize = 14.sp), color = colors.dim, align = TextAlign.Center)
    }
}

/**
 * Champ de saisie du social (`.auth-field` sans libellé) : 48 dp sur `--bg`, bord accent et halo au focus. Entrée :
 * [onSubmit]. Sur TV, OK ouvre le clavier du système.
 */
@Composable
fun SocialField(
    state: TextFieldState,
    placeholder: String,
    modifier: Modifier = Modifier,
    focusRequester: FocusRequester? = null,
    invalid: Boolean = false,
    onSubmit: () -> Unit = {},
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    var focused by remember { mutableStateOf(false) }
    val border by animateColorAsState(if (invalid) colors.danger else if (focused) colors.accent else colors.inputBorder, label = "socialFieldBorder")
    val shape = RoundedCornerShape(12.dp)
    val textStyle = type.body15.copy(fontSize = 16.sp, color = colors.text)
    Box(
        modifier.height(48.dp)
            .ring(RingStyle(colors.accent.copy(alpha = 0.35f), 3.dp, 1.5.dp), 12.dp) { if (focused) 1f else 0f }
            .clip(shape).background(colors.bg).border(1.dp, border, shape).padding(horizontal = 14.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (state.text.isEmpty()) LsText(placeholder, style = textStyle, color = colors.dim.copy(alpha = 0.8f), maxLines = 1)
        BasicTextField(
            state = state,
            modifier = Modifier.navLeaf().fillMaxWidth().let { m -> focusRequester?.let { m.focusRequester(it) } ?: m }.onFocusChanged { focused = it.isFocused },
            textStyle = textStyle,
            cursorBrush = SolidColor(colors.accent),
            lineLimits = TextFieldLineLimits.SingleLine,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
            onKeyboardAction = KeyboardActionHandler { onSubmit() },
        )
    }
}

/** Encadré « Inviter un ami » (friendsWall.ts) : QR code du lien libre, bouton copier et pseudo de l'utilisateur. */
@Composable
fun InviteFriendCard(inviteUrl: String?, meHandle: String?) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val en = SocialStrings.current.isEnglish
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText(if (en) "Invite a friend" else "Inviter un ami", style = type.cardTitle.copy(fontSize = 17.sp, fontWeight = FontWeight.ExtraBold), color = colors.textHi, maxLines = 1)
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.Top) {
            if (inviteUrl != null) {
                QrImage(inviteUrl, if (en) "Invite link QR code" else "QR code du lien d’invitation", Modifier.size(108.dp).clip(RoundedCornerShape(10.dp)))
            }
            InviteCardDetails(inviteUrl, meHandle, en, Modifier.weight(1f))
        }
    }
}

@Composable
private fun InviteCardDetails(inviteUrl: String?, meHandle: String?, en: Boolean, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val clipboard = LocalClipboardManager.current
    var copied by remember(inviteUrl) { mutableStateOf(false) }
    val desc = inviteDescription(inviteUrl != null, en)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(desc, style = type.bodySmall.copy(fontSize = 13.sp), color = colors.muted)
        if (inviteUrl != null) {
            val label = inviteCopyLabel(copied, en)
            LsButton(label, { clipboard.setText(AnnotatedString(inviteUrl)); copied = true }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        if (meHandle != null) {
            LsText(if (en) "Your handle: $meHandle" else "Ton pseudo : $meHandle", style = type.cardMeta.copy(fontSize = 13.sp), color = colors.dim)
        }
    }
}

private fun inviteDescription(hasLink: Boolean, en: Boolean): String = when {
    hasLink && en -> "Scan with a phone or send the link: they land straight in your friends."
    hasLink -> "Scanne avec un téléphone ou envoie le lien : la personne arrive directement dans tes amis."
    en -> "No free invite link left: share your handle."
    else -> "Plus de lien d’invitation libre : donne ton pseudo."
}

private fun inviteCopyLabel(copied: Boolean, en: Boolean): String = when {
    copied && en -> "Link copied"
    copied -> "Lien copié"
    en -> "Copy link"
    else -> "Copier le lien"
}

/** Encadré « Sur ce compte » (friendsWall.ts) : profils du foyer en grille 3 colonnes (avatar + nom). */
@Composable
fun HouseholdSidebarCard(household: List<Friend>, memory: FocusMemory) {
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val en = SocialStrings.current.isEnglish
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsText(fs.onThisAccount, style = type.cardTitle.copy(fontSize = 17.sp, fontWeight = FontWeight.ExtraBold), color = colors.textHi, maxLines = 1)
        LsText(
            if (en) "Profiles in your household, separate from your friends." else "Les profils de ton foyer, à part de tes amis.",
            style = type.bodySmall.copy(fontSize = 13.sp),
            color = colors.muted,
        )
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            household.chunked(3).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { p -> HouseholdMemberTile(p, memory, Modifier.weight(1f)) }
                    repeat(3 - row.size) { androidx.compose.foundation.layout.Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun HouseholdMemberTile(p: Friend, memory: FocusMemory, modifier: Modifier) {
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    FocusableCard({ nav.go(Route.FriendProfile(p.pid)) }, modifier.focusKey(memory, "whome:${p.pid}"), contentDescription = p.displayName) {
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                .background(if (active) colors.surface2 else colors.surface)
                .padding(horizontal = 4.dp, vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            FriendAvatar(p.displayName, p.avatarColor, 44.dp, status = p.status.takeIf { it != PresenceStatus.Offline }, avatar = p.avatar)
            LsText(p.displayName, style = type.cardMeta.copy(fontSize = 13.sp), color = colors.soft, maxLines = 1, align = TextAlign.Center)
        }
    }
}
