package app.laststream.core.demo

import app.laststream.core.model.Account
import app.laststream.core.model.AvatarArt
import app.laststream.core.model.AvatarCatalog
import app.laststream.core.model.AvatarChoice
import app.laststream.core.model.AvatarCollection
import app.laststream.core.model.HouseholdInvite
import app.laststream.core.model.HouseholdLink
import app.laststream.core.model.InviteCheck
import app.laststream.core.model.Profile
import app.laststream.core.model.ProfileDraft
import app.laststream.core.model.ProfilePrefs
import app.laststream.core.model.ReferralTicket
import app.laststream.core.model.SignupInfo
import app.laststream.core.model.SyncDeviceCode
import app.laststream.core.model.SyncService
import app.laststream.core.model.SyncState
import app.laststream.core.repo.AccountRepository
import app.laststream.core.repo.AuthState
import app.laststream.core.repo.ConnectionsRepository
import kotlinx.coroutines.flow.MutableStateFlow

/** Serveur public : vignettes des avatars et liens de démonstration. */
private const val DEMO_BASE = "https://app.laststream.app"

/**
 * Compte de démonstration : profils modifiables en mémoire, réglages gardés le temps de la session, quelques avatars
 * (vignettes du serveur public). [read] / [write] : compte de [DemoGraph] (le sélecteur de profils le relit).
 */
class DemoAccountRepository(
    private val state: MutableStateFlow<AuthState>,
    private val read: () -> Account,
    private val write: (Account) -> Unit,
) : AccountRepository {
    private val prefs = mutableMapOf<String, ProfilePrefs>()
    private var next = 3

    override suspend fun signupInfo() = SignupInfo(serverEmpty = false, inviteOnly = true)

    override suspend fun checkInvite(code: String) =
        if (code.length >= 4) InviteCheck(true, inviter = "Démo") else InviteCheck(false, reason = "unknown")

    override suspend fun signUp(username: String, password: String, invite: String?): Result<Unit> = runCatching {
        require(username.trim().length >= 3 && password.length >= 8) { "invalid_body" }
        state.value = AuthState.SignedIn(read(), null)
    }

    override suspend fun createProfile(draft: ProfileDraft): Result<Profile> = runCatching {
        val p = apply(Profile("p${next++}", draft.name?.trim().orEmpty().ifEmpty { "Profil" }, color = "#ff5a36"), draft)
        publish(read().profiles + p)
        p
    }

    override suspend fun updateProfile(profileId: String, draft: ProfileDraft): Result<Profile> = runCatching {
        val p = apply(read().profiles.first { it.id == profileId }, draft)
        publish(read().profiles.map { if (it.id == profileId) p else it })
        p
    }

    override suspend fun deleteProfile(profileId: String): Result<Unit> = runCatching {
        publish(read().profiles.filter { it.id != profileId })
    }

    override suspend fun deleteAccount(password: String): Result<Unit> = runCatching {
        require(password.isNotEmpty()) { "invalid_password" }
        state.value = AuthState.SignedOut
    }

    override suspend fun prefsOf(profileId: String): ProfilePrefs? = prefs[profileId]

    override suspend fun savePrefs(profileId: String, prefs: ProfilePrefs): Result<Unit> = runCatching { this.prefs[profileId] = prefs }

    override suspend fun avatarCatalog() = AvatarCatalog(
        families = listOf("anime" to "Animés", "jeux" to "Jeux vidéo"),
        collections = listOf(
            AvatarCollection("demon-slayer-kimetsu-no-yaiba", "Demon Slayer", "anime", kid = false, previews = listOf("tanjiro-kamado")),
            AvatarCollection("amiibo-mario", "Mario", "jeux", kid = true, previews = listOf("mario", "luigi")),
        ),
        featured = DEMO_CHARS.getValue("amiibo-mario").take(2).map { (id, name) -> AvatarChoice("col:amiibo-mario:$id", name, "$DEMO_BASE/avatars/i/amiibo-mario/$id.webp") },
    )

    override fun avatarImage(value: String?): String? = AvatarArt.imageUrl(value, DEMO_BASE)

    override suspend fun avatarsOf(collectionId: String): List<AvatarChoice> = DEMO_CHARS[collectionId].orEmpty().map { (id, name) ->
        AvatarChoice("col:$collectionId:$id", name, "$DEMO_BASE/avatars/i/$collectionId/$id.webp")
    }

    private fun apply(p: Profile, d: ProfileDraft): Profile {
        val kid = d.kid ?: p.kid
        val avatar = if (d.clearAvatar) null else d.avatar ?: p.avatar
        return p.copy(
            name = d.name?.trim()?.ifEmpty { null } ?: p.name,
            color = d.color ?: p.color,
            avatar = avatar,
            avatarUrl = AvatarArt.imageUrl(avatar, DEMO_BASE),
            kid = kid,
            kidMaxAge = if (kid) d.kidMaxAge ?: p.kidMaxAge ?: 12 else null,
            hasPin = if (d.clearPin) false else d.pin != null || p.hasPin,
        )
    }

    private fun publish(profiles: List<Profile>) {
        val acc = read().copy(profiles = profiles)
        write(acc)
        val open = (state.value as? AuthState.SignedIn)?.profile?.let { o -> profiles.firstOrNull { it.id == o.id } }
        if (state.value is AuthState.SignedIn) state.value = AuthState.SignedIn(acc, open)
    }

    private companion object {
        val DEMO_CHARS = mapOf(
            "amiibo-mario" to listOf("mario" to "Mario", "luigi" to "Luigi", "peach" to "Peach", "yoshi" to "Yoshi"),
            "demon-slayer-kimetsu-no-yaiba" to listOf("tanjiro-kamado" to "Tanjiro Kamado", "nezuko-kamado" to "Nezuko Kamado"),
        )
    }
}

/** Services reliés de démonstration : Trakt se relie aussitôt, invitations au foyer en mémoire. */
class DemoConnectionsRepository : ConnectionsRepository {
    private val linked = mutableSetOf<SyncService>()
    private val invites = mutableListOf<HouseholdInvite>()

    override suspend fun syncStates(profileId: String) = SyncService.entries.map {
        SyncState(it, available = true, connected = it in linked, username = if (it in linked) "demo" else null)
    }

    override suspend fun startSync(profileId: String, service: SyncService) = Result.success(
        SyncDeviceCode(service, "DEMO1234", "https://example.invalid/activate", "https://example.invalid/activate", 600, 1, "pending-demo"),
    )

    override suspend fun awaitSync(profileId: String, code: SyncDeviceCode): Result<Boolean> {
        linked += code.service
        return Result.success(true)
    }

    override suspend fun runSync(profileId: String, service: SyncService) = Result.success(Unit)

    override suspend fun unlinkSync(profileId: String, service: SyncService): Result<Unit> {
        linked -= service
        return Result.success(Unit)
    }

    override suspend fun householdInvites(): List<HouseholdInvite> = invites.toList()

    override suspend fun createHouseholdInvite(profileId: String): Result<HouseholdLink> {
        val id = "inv${invites.size + 1}"
        invites += HouseholdInvite(id, profileId, "Profil", "2026-12-18T10:00:00.000Z", "pending")
        return Result.success(HouseholdLink(id, "$DEMO_BASE/#/foyer/demo-$id", "2026-12-18T10:00:00.000Z"))
    }

    override suspend fun revokeHouseholdInvite(inviteId: String): Result<Unit> {
        invites.replaceAll { if (it.id == inviteId) it.copy(state = "revoked") else it }
        return Result.success(Unit)
    }

    private val tickets = mutableListOf(
        ReferralTicket("t1", 4821, "used", "$DEMO_BASE/?invite=LS-DEMO-0001", "Regarde ça !", invitee = "Camille"),
        ReferralTicket("t2", 4822, "sent", "$DEMO_BASE/?invite=LS-DEMO-0002", expiresAt = "2026-12-29T10:00:00.000Z"),
        ReferralTicket("t3", 4823, "free", "$DEMO_BASE/?invite=LS-DEMO-0003"),
        ReferralTicket("t4", 4824, "free", "$DEMO_BASE/?invite=LS-DEMO-0004"),
    )

    override suspend fun referrals(): List<ReferralTicket> = tickets.toList()

    override suspend fun updateReferralMessage(ticketId: String, message: String) = editTicket(ticketId) { it.copy(message = message.take(280).ifEmpty { null }) }

    override suspend fun markReferralSent(ticketId: String, sent: Boolean): Result<Unit> =
        editTicket(ticketId) { it.copy(state = if (sent) "sent" else "free", expiresAt = if (sent) "2026-12-29T10:00:00.000Z" else null) }.map { }

    override suspend fun regenerateReferral(ticketId: String) = editTicket(ticketId) { it.copy(state = "free", url = it.url + "R", expiresAt = null) }

    private fun editTicket(id: String, change: (ReferralTicket) -> ReferralTicket): Result<ReferralTicket> {
        val i = tickets.indexOfFirst { it.id == id }
        if (i < 0) return Result.failure(IllegalArgumentException("invite_not_found"))
        if (tickets[i].state == "used") return Result.failure(IllegalStateException("invite_used"))
        tickets[i] = change(tickets[i])
        return Result.success(tickets[i])
    }
}
