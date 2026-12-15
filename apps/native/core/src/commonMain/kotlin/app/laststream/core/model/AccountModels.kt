package app.laststream.core.model

// Compte, profils et réglages du profil (apps/web/src/data/userApi.ts, prefsSync.ts, langPrefs.ts, syncApi.ts,
// householdApi.ts). Données pures : les correspondances JSON sont dans core.data.

/** Écran d'inscription (`GET /user/signup-info`) : serveur vide (premier compte), inscription sur invitation, maintenance. */
data class SignupInfo(val serverEmpty: Boolean = false, val inviteOnly: Boolean = true, val maintenance: Boolean = false)

/** Vérification d'un lien d'invitation (`GET /user/invites/check`) : [inviter] = pseudo du parrain, [reason] si refusé. */
data class InviteCheck(val valid: Boolean, val inviter: String? = null, val reason: String? = null)

/**
 * Création ou modification d'un profil (`ProfileInput` du web). Champ null : inchangé (création : valeur par défaut du
 * serveur). [clearAvatar] retire l'avatar illustré (initiale sur la couleur), [clearPin] retire le code PIN.
 */
data class ProfileDraft(
    val name: String? = null,
    /** Couleur #RRGGBB. */
    val color: String? = null,
    /** `col:<collection>:<personnage>` (ou une valeur illustrée déjà en place). */
    val avatar: String? = null,
    val clearAvatar: Boolean = false,
    val kid: Boolean? = null,
    /** 10, 12, 16 ou 18. */
    val kidMaxAge: Int? = null,
    /** Code PIN à 4 chiffres. */
    val pin: String? = null,
    val clearPin: Boolean = false,
)

/** Règle de langue d'un genre (`GenrePrefs` du web) : audio `main` / `vo` / code, sous-titres `none` / `main` / `forced` / code. */
data class GenreRule(val on: Boolean = false, val audio: String = "main", val subs: String = "main", val ifForeign: Boolean = true)

/** Langues audio et sous-titres du profil (`LangPrefs` du web), mêmes codes : `vo` (version originale), `none`, `main`. */
data class LangPrefs(
    val audio: String = "fr",
    val audio2: String = "vo",
    val subsOn: Boolean = true,
    val subs: String = "main",
    val learn: Boolean = false,
    val learnLang: String = "en",
    val anime: GenreRule = GenreRule(audio = "ja", subs = "fr"),
    val cartoon: GenreRule = GenreRule(),
    val docs: GenreRule = GenreRule(),
    val series: GenreRule = GenreRule(),
)

/**
 * Réglages du profil synchronisés avec le compte (`GET/PUT /user/profiles/:id/settings`, `snapshotPrefs` du web). Null :
 * absent du compte (la valeur par défaut s'applique). [bandwidth] : `auto` ou un débit en Mb/s ; [sensitive] : JSON brut
 * des scènes sensibles (`{"categories":[…],"mode":"blur"}`) ; [homeGenres] : genres exclus de l'accueil (identifiants
 * TMDB en texte, ou `anime`, `telenovela`).
 */
data class ProfilePrefs(
    val themeId: String? = null,
    val accent: String? = null,
    val palette: String? = null,
    val region: String? = null,
    val autoplay: Boolean? = null,
    val bandwidth: String? = null,
    val skipIntro: Boolean? = null,
    val skipRecap: Boolean? = null,
    val skipNext: Boolean? = null,
    val skipFiller: Boolean? = null,
    val lateNight: Boolean? = null,
    val hideSpoilers: Boolean? = null,
    val sensitive: String? = null,
    val trailerAutoplay: Boolean? = null,
    val langPrefs: LangPrefs? = null,
    val langDubOnly: Boolean? = null,
    val homeGenres: List<String>? = null,
    /** Ambiances personnelles (« Mes ambiances ») : tableau JSON brut `[{name, colors, fontTitle}]`, validé côté interface. */
    val customPalettes: String? = null,
)

/** Collection d'avatars (`/avatars/catalog.json`) : [kid] = proposée aux profils enfants, [previews] = personnages connus. */
data class AvatarCollection(val id: String, val name: String, val family: String = "", val kid: Boolean = false, val previews: List<String> = emptyList())

/** Avatar proposé : valeur enregistrée sur le profil (`col:<collection>:<personnage>`), nom et vignette. */
data class AvatarChoice(val value: String, val name: String, val imageUrl: String)

/** Catalogue des avatars : familles (identifiant → libellé), collections et « les plus choisis ». */
data class AvatarCatalog(
    val families: List<Pair<String, String>> = emptyList(),
    val collections: List<AvatarCollection> = emptyList(),
    val featured: List<AvatarChoice> = emptyList(),
)

/** Services de suivi reliés par le serveur (OAuth « appareil » : le serveur garde les jetons). */
enum class SyncService { Trakt, Simkl }

/** État du lien d'un service pour le profil (`SyncServiceState` du web). */
data class SyncState(
    val service: SyncService,
    val available: Boolean,
    val connected: Boolean = false,
    val username: String? = null,
    val lastSyncAt: String? = null,
    val lastError: String? = null,
)

/** Code à saisir sur le site du service ([qrUrl] : même page, code prérempli quand le service le permet). */
data class SyncDeviceCode(
    val service: SyncService,
    val userCode: String,
    val verificationUrl: String,
    val qrUrl: String,
    val expiresInSec: Int,
    val intervalSec: Int,
    val pending: String,
)

/** Invitation au foyer d'un profil (`HouseholdInviteDto`) : état `pending`, `used`, `expired` ou `revoked`. */
data class HouseholdInvite(val id: String, val profileId: String, val profileName: String, val expiresAt: String, val state: String)

/** Lien d'invitation au foyer créé pour un profil (à envoyer au membre invité). */
data class HouseholdLink(val id: String, val url: String, val expiresAt: String)

/** Billet de parrainage du compte : état `free`, `sent`, `used` ou `revoked` ; [url] = lien d'inscription à envoyer. */
data class ReferralTicket(
    val id: String,
    val number: Int,
    val state: String,
    val url: String,
    val message: String? = null,
    val expiresAt: String? = null,
    val invitee: String? = null,
)
