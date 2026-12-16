package app.laststream.core.api

import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals

/** Concept 3 — aller-retour JSON des DTO du compte, de la synchro Trakt / Simkl et du foyer (formes de services/core). */
class AccountApiContractTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }

    private fun <T> roundTrip(ser: KSerializer<T>, sample: String) {
        val value = json.decodeFromString(ser, sample)
        assertEquals(value, json.decodeFromString(ser, json.encodeToString(ser, value)), "aller-retour ${ser.descriptor.serialName}")
    }

    @Test
    fun allerRetourDesDtoDuCompte() {
        roundTrip(SignupInfoDto.serializer(), """{"serverEmpty":true,"inviteOnly":false,"maintenance":false}""")
        roundTrip(InviterDto.serializer(), """{"name":"Bob","handle":"Bob#A1B2","avatar":null}""")
        roundTrip(InviteCheckDto.serializer(), """{"valid":true,"inviter":{"name":"Bob"},"message":"Salut","picks":[],"expiresAt":null,"number":1234}""")
        roundTrip(RegisterDto.serializer(), """{"username":"zoe","password":"motdepasse","invite":"LS-ABCD-EFGH-IJKL"}""")
        roundTrip(PasswordDto.serializer(), """{"password":"secret"}""")
    }

    @Test
    fun allerRetourDesDtoDeSynchro() {
        val link = """{"service":"trakt","connected":true,"username":"alice","options":{"history":true,"watchlist":false,"scrobble":true,"playback":true},"lastSyncAt":null,"lastError":"reconnect","connectedAt":"x"}"""
        roundTrip(SyncOptionsDto.serializer(), """{"history":true,"watchlist":false,"scrobble":true,"playback":false}""")
        roundTrip(SyncLinkDto.serializer(), link)
        roundTrip(SyncServiceStateDto.serializer(), """{"available":true,"configured":true,"link":$link}""")
        roundTrip(SyncStatesDto.serializer(), """{"services":{"trakt":{"available":true,"configured":true,"link":null},"simkl":{"available":false,"configured":false,"link":null}}}""")
        roundTrip(SyncDeviceDto.serializer(), """{"userCode":"AB12","verificationUrl":"https://trakt.tv/activate","verificationUrlComplete":"https://simkl.com/pin/AB12","expiresAt":"x","interval":5,"pending":"p"}""")
        roundTrip(SyncPendingDto.serializer(), """{"pending":"p"}""")
        roundTrip(SyncPollDto.serializer(), """{"status":"slow_down","link":null}""")
        roundTrip(SyncRunDto.serializer(), """{"force":true}""")
    }

    @Test
    fun allerRetourDesDtoDuFoyer() {
        roundTrip(HouseholdInviteDto.serializer(), """{"id":"i1","profileId":"p2","profileName":"Léo","createdAt":"x","expiresAt":"y","state":"used","usedAt":"z"}""")
        roundTrip(HouseholdInvitesDto.serializer(), """{"invites":[{"id":"i1","profileId":"p2"}],"linkedProfileIds":["p3"]}""")
        roundTrip(HouseholdCreateDto.serializer(), """{"ttlHours":168}""")
        roundTrip(HouseholdCreatedDto.serializer(), """{"id":"i1","token":"t","expiresAt":"y"}""")
    }

    @Test
    fun allerRetourDesDtoDuParrainage() {
        val inv = """{"id":"t1","code":"LS-A","state":"used","createdAt":"x","sentAt":"y","usedAt":"z","revokedAt":null,"message":"Salut","picks":[],"expiresAt":"w","number":1234,"invitee":"Camille"}"""
        roundTrip(ReferralInviteDto.serializer(), inv)
        roundTrip(ReferralInvitesDto.serializer(), """{"quota":4,"invites":[$inv]}""")
        roundTrip(ReferralInviteWrapDto.serializer(), """{"invite":$inv}""")
        roundTrip(ReferralMessageDto.serializer(), """{"message":"Salut"}""")
        roundTrip(ReferralSentDto.serializer(), """{"sent":true}""")
    }
}
