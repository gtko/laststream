package app.laststream.core.repo

import app.laststream.core.model.AvatarArt
import app.laststream.core.model.AvatarCatalog
import app.laststream.core.model.AvatarChoice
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

/**
 * Compte et profils (auth-ui.ts, profile-editor.ts, account-delete.ts, prefsSync.ts du web) : inscription, gestion des
 * profils (par le profil principal), réglages du profil synchronisés, catalogue des avatars, suppression du compte.
 * Après une modification des profils, `AuthRepository.state` porte la nouvelle liste.
 */
interface AccountRepository {
    suspend fun signupInfo(): SignupInfo
    suspend fun checkInvite(code: String): InviteCheck
    /** Crée le compte (lien d'invitation ou clé bêta [invite]) puis ouvre la session. */
    suspend fun signUp(username: String, password: String, invite: String?): Result<Unit>
    suspend fun createProfile(draft: ProfileDraft): Result<Profile>
    suspend fun updateProfile(profileId: String, draft: ProfileDraft): Result<Profile>
    suspend fun deleteProfile(profileId: String): Result<Unit>
    /** Supprime le compte et toutes ses données (mot de passe exigé), puis ferme la session. */
    suspend fun deleteAccount(password: String): Result<Unit>
    /** Réglages du profil enregistrés au compte, null si illisibles (hors ligne). */
    suspend fun prefsOf(profileId: String): ProfilePrefs?
    /** Envoie les réglages non nuls (les autres clés du compte restent intactes). */
    suspend fun savePrefs(profileId: String, prefs: ProfilePrefs): Result<Unit>
    suspend fun avatarCatalog(): AvatarCatalog
    suspend fun avatarsOf(collectionId: String): List<AvatarChoice>
    /** Image de l'avatar enregistré [value] (`col:…`, `dicebear:…`) d'un profil ou d'un ami, null pour l'initiale. */
    fun avatarImage(value: String?): String? = AvatarArt.imageUrl(value, null)
}

/**
 * Services reliés au profil (syncTrakt.ts, household.ts, invites.ts du web) : synchro Trakt / Simkl par code « appareil »
 * (le serveur parle seul aux services), invitations au foyer (un profil reçoit son propre identifiant) et parrainage.
 */
interface ConnectionsRepository {
    suspend fun syncStates(profileId: String): List<SyncState>
    suspend fun startSync(profileId: String, service: SyncService): Result<SyncDeviceCode>
    /** Attend la validation du code sur le site du service ; true une fois relié, false si expiré ou refusé. */
    suspend fun awaitSync(profileId: String, code: SyncDeviceCode): Result<Boolean>
    suspend fun runSync(profileId: String, service: SyncService): Result<Unit>
    suspend fun unlinkSync(profileId: String, service: SyncService): Result<Unit>
    suspend fun householdInvites(): List<HouseholdInvite>
    suspend fun createHouseholdInvite(profileId: String): Result<HouseholdLink>
    suspend fun revokeHouseholdInvite(inviteId: String): Result<Unit>
    /** Billets de parrainage du compte (invites.ts du web) ; vide si le serveur n'en propose pas. */
    suspend fun referrals(): List<ReferralTicket>
    /** Mot du parrain joint au billet (280 caractères au plus). */
    suspend fun updateReferralMessage(ticketId: String, message: String): Result<ReferralTicket>
    /** Billet marqué envoyé (valable 14 jours) ou remis libre. */
    suspend fun markReferralSent(ticketId: String, sent: Boolean): Result<Unit>
    /** Régénère un billet non utilisé : l'ancien lien ne marche plus. */
    suspend fun regenerateReferral(ticketId: String): Result<ReferralTicket>
}
