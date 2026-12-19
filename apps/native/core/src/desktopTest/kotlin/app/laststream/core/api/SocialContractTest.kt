package app.laststream.core.api

import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Concept 3 — Contrats de l'API sociale et des salons :
 * - aller-retour JSON de chaque DTO de SocialDtos.kt (forme réelle du serveur → objet → JSON → même objet) ;
 * - dérive : chaque DTO qui a un équivalent dans packages/protocol (social.ts, party.ts, source unique partagée avec le
 *   serveur) a les mêmes noms de champs, au détail près des champs que l'app native ne lit pas (listés ici).
 */
class SocialContractTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }

    private fun <T> roundTrip(ser: KSerializer<T>, sample: String) {
        val value = json.decodeFromString(ser, sample)
        assertEquals(value, json.decodeFromString(ser, json.encodeToString(ser, value)), "aller-retour ${ser.descriptor.serialName}")
    }

    private val handle = """{"name":"Camille","tag":"7KQ2","full":"Camille#7KQ2"}"""
    private val friend = """{"pid":"f1","handle":$handle,"avatarColor":"#7C5CFF","status":"online","household":false,"favorite":true,"muted":false,
        "customStatus":{"emoji":"🍿","text":"Film","expiresAt":9},"watching":{"type":"movie","tmdbId":603,"title":"Matrix","paused":false,"pos":12.5,"duration":8000,"at":1,"movedAt":2},"lastSeen":5}"""
    private val home = """{"pid":"f1","handle":$handle,"avatarColor":"#7C5CFF","nickname":"Cam"}"""
    private val room = """{"id":"abcdefghijklmnop","visibility":"public","title":"Matrix","poster":"/p.jpg","language":"fr","media":{"type":"movie","tmdbId":603,"imdbId":"tt0133093","season":null,"episode":null},"fingerprint":{"fileName":"m.mkv","size":1,"hash":null},"host":"Ana","participants":2,"maxParticipants":8,"createdAt":1}"""
    private val message = """{"id":"m1","conv":"dm:f1","from":"f1","to":"p1","kind":"title","body":"","title":{"type":"movie","tmdbId":603,"title":"Matrix","poster":"/p.jpg","year":1999,"rating":4.5},"party":{"partyId":"r","title":"T"},"reactions":[{"emoji":"🔥","count":2,"mine":true}],"createdAt":3,"readAt":4}"""

    @Test
    fun allerRetourDeChaqueDtoSocial() {
        roundTrip(HandleDto.serializer(), handle)
        roundTrip(CustomStatusDto.serializer(), """{"emoji":"🍿","text":"Film","expiresAt":9}""")
        roundTrip(WatchingDto.serializer(), """{"type":"series","tmdbId":1399,"title":"GoT","season":1,"episode":2,"poster":"/g.jpg","paused":true}""")
        roundTrip(FriendViewDto.serializer(), friend)
        roundTrip(FriendRequestDto.serializer(), """{"pid":"r1","handle":$handle,"avatarColor":"#FF5A36","createdAt":7}""")
        roundTrip(FriendsResponseDto.serializer(), """{"friends":[$friend],"household":[],"incoming":[],"outgoing":[]}""")
        roundTrip(RequestOutcomeDto.serializer(), """{"friend":$friend}""")
        roundTrip(HandleWriteDto.serializer(), """{"handle":"Camille#7KQ2"}""")
        roundTrip(SocialMeDto.serializer(), """{"pid":"p1","handle":$handle,"status":"dnd","avatarColor":"#000000"}""")
        roundTrip(StatusWriteDto.serializer(), """{"status":"away"}""")
        roundTrip(RelationWriteDto.serializer(), """{"favorite":true}""")
        roundTrip(ProfileBannerDto.serializer(), """{"tmdbId":603,"type":"movie","backdrop":"/b.jpg","title":"Matrix","posY":40}""")
        roundTrip(ProfileFavoriteDto.serializer(), """{"tmdbId":603,"type":"movie","title":"Matrix","poster":"/p.jpg"}""")
        roundTrip(ProfileStatsDto.serializer(), """{"hoursWatched":12.5,"notes":3,"friends":4}""")
        roundTrip(SocialProfileDto.serializer(), """{"pid":"f1","handle":$handle,"avatarColor":"#7C5CFF","bio":"b","favorites":[],"stats":{"friends":1},"friendSince":1,"commonTitles":2,"mutualFriends":3}""")
        roundTrip(MediaRefDto.serializer(), """{"type":"series","tmdbId":1,"season":1,"episode":2}""")
        roundTrip(TitleRefDto.serializer(), """{"type":"movie","tmdbId":603,"title":"Matrix"}""")
        roundTrip(PartyRefDto.serializer(), """{"partyId":"r","title":"T"}""")
        roundTrip(ReactionDto.serializer(), """{"emoji":"🔥","count":2,"mine":false}""")
        roundTrip(MessageDto.serializer(), message)
        roundTrip(GroupInfoDto.serializer(), """{"id":"g1","name":"Ciné","ownerPid":"p1","members":[$friend]}""")
        roundTrip(ConversationDto.serializer(), """{"conv":"dm:f1","last":$message,"unread":2,"pid":"f1","handle":$handle,"avatarColor":"#7C5CFF"}""")
        roundTrip(ConversationsDto.serializer(), """{"conversations":[{"conv":"g:g1","unread":0,"group":{"id":"g1","name":"Ciné","ownerPid":"p1","members":[]}}]}""")
        roundTrip(MessagesDto.serializer(), """{"messages":[$message]}""")
        roundTrip(MessageEnvelopeDto.serializer(), """{"message":$message}""")
        roundTrip(NewMessageDto.serializer(), """{"kind":"text","body":"Salut"}""")
        roundTrip(NoteAuthorDto.serializer(), """{"pid":"f1","handle":$handle,"avatarColor":"#7C5CFF"}""")
        roundTrip(FriendNoteDto.serializer(), """{"id":"n1","author":{"pid":"f1","handle":$handle,"avatarColor":"#7C5CFF"},"pos":12,"kind":"emoji","body":"😂","createdAt":1,"media":{"type":"movie","tmdbId":603},"hidden":true}""")
        roundTrip(FriendNotesDto.serializer(), """{"notes":[]}""")
        roundTrip(NoteHeatmapDto.serializer(), """{"buckets":[0,2,1]}""")
        roundTrip(NoteWriteDto.serializer(), """{"type":"series","tmdbId":1399,"season":1,"episode":2,"pos":30.5,"kind":"emoji","body":"🔥"}""")
        roundTrip(NoteReplyDto.serializer(), """{"note":{"id":"n9","author":{"pid":"p1","handle":$handle,"avatarColor":"#FF6B5B"},"pos":30,"kind":"emoji","body":"🔥","createdAt":2}}""")
        roundTrip(HistoryItemDto.serializer(), """{"type":"movie","tmdbId":603,"title":"Matrix","pos":10,"duration":20,"watched":true,"updatedAt":3}""")
        roundTrip(HistoryDto.serializer(), """{"items":[]}""")
        roundTrip(ActivityMediaDto.serializer(), """{"type":"series","tmdbId":1,"title":"S","season":1,"episode":1}""")
        roundTrip(ActivityItemDto.serializer(), """{"id":"a1","pid":"f1","handle":$handle,"avatarColor":"#7C5CFF","kind":"rated","media":{"type":"movie","tmdbId":603,"title":"Matrix"},"rating":4.5,"at":9}""")
        roundTrip(ActivityDto.serializer(), """{"items":[]}""")
        roundTrip(HomeFriendDto.serializer(), home)
        roundTrip(HomeMediaDto.serializer(), """{"type":"movie","tmdbId":603,"title":"Matrix","poster":"/p.jpg"}""")
        roundTrip(HomeWatchingItemDto.serializer(), """{"friend":$home,"media":{"type":"movie","tmdbId":603},"pos":10,"duration":20,"finished":false,"live":true,"updatedAt":1}""")
        roundTrip(HomeWatchingDto.serializer(), """{"items":[]}""")
        roundTrip(EveningRecurrenceDto.serializer(), """{"freq":"weekly","interval":2,"until":99}""")
        roundTrip(EveningGuestDto.serializer(), """{"profile":$home,"response":"yes","respondedAt":3}""")
        roundTrip(EveningDto.serializer(), """{"id":"e1","title":"Ciné","startsAt":10,"tz":"Europe/Paris","host":$home,"isHost":true,"guests":[],"recurrence":{"freq":"weekly","interval":1},"status":"scheduled","overridden":false,"party":{"partyId":"r","title":"T"}}""")
        roundTrip(EveningPageDto.serializer(), """{"items":[],"nextCursor":null}""")
        roundTrip(CreateEveningDto.serializer(), """{"title":"Ciné","startsAt":10,"tz":"Europe/Paris","guests":["f1"]}""")
        roundTrip(EveningResponseWriteDto.serializer(), """{"response":"maybe"}""")
        roundTrip(LiveTicketDto.serializer(), """{"wsPath":"/user/social/live?ticket=x"}""")
    }

    @Test
    fun allerRetourDeChaqueDtoDesSalons() {
        roundTrip(PartyMediaDto.serializer(), """{"type":"series","tmdbId":1399,"imdbId":null,"season":1,"episode":2}""")
        roundTrip(FingerprintDto.serializer(), """{"fileName":"m.mkv","size":123,"hash":"h"}""")
        roundTrip(RoomInfoDto.serializer(), room)
        roundTrip(RoomEnvelopeDto.serializer(), """{"room":$room}""")
        roundTrip(PartyListItemDto.serializer(), """{"id":"abcdefghijklmnop","title":"Matrix","poster":null,"language":"fr","mediaType":"movie","host":"Ana","participants":1,"maxParticipants":8,"createdAt":"2026-12-15T20:00:00Z"}""")
        roundTrip(PartyListDto.serializer(), """{"rooms":[],"nextCursor":null}""")
        roundTrip(CreatePartyMediaDto.serializer(), """{"type":"movie","tmdbId":603}""")
        roundTrip(CreatePartyDto.serializer(), """{"profileId":"p1","visibility":"private","title":"Matrix","poster":"/p.jpg","media":{"type":"movie","tmdbId":603}}""")
        roundTrip(ProfileIdDto.serializer(), """{"profileId":"p1"}""")
        roundTrip(InviteLinkWriteDto.serializer(), """{"profileId":"p1","rotate":false}""")
        roundTrip(PidDto.serializer(), """{"pid":"f1"}""")
        roundTrip(JoinTicketDto.serializer(), """{"ticket":"t","expiresAt":"x","wsPath":"/party/abcdefghijklmnop/ws?ticket=t","room":$room}""")
        roundTrip(PartyInviteDto.serializer(), """{"token":"tok","expiresAt":"x"}""")
        roundTrip(PlaybackStateDto.serializer(), """{"playing":true,"pos":12.5,"at":1000,"rev":3}""")
        roundTrip(ParticipantDto.serializer(), """{"username":"Ana","avatarColor":"#000000","host":true,"muted":false,"joinedAt":1,"peerId":"x","ready":true,"quality":"1080p","status":"ready"}""")
        roundTrip(ChatLineDto.serializer(), """{"id":"c1","from":"Ana","text":"Salut","at":1,"pos":12.5}""")
        roundTrip(PartySettingsDto.serializer(), """{"control":"host","waitLate":"10s","reactions":"discreet"}""")
        roundTrip(YouDto.serializer(), """{"username":"Ana","host":true,"muted":false,"peerId":"x"}""")
        roundTrip(ServerFrameDto.serializer(), """{"t":"welcome","you":{"username":"Ana","host":true,"muted":false,"peerId":"x"},"room":$room,"state":{"playing":false,"pos":0,"at":1,"rev":1},"serverTime":5,"participants":[],"chat":[],"settings":{"control":"all","waitLate":"always","reactions":"float"},"countdownAt":null,"vote":null}""")
        roundTrip(ClientFrameDto.serializer(), """{"t":"ctl","action":"seek","pos":42.5}""")
    }

    // ---------- dérive avec packages/protocol ----------

    private val protocol: String by lazy {
        val root = File(System.getProperty("laststream.repo.root") ?: "../../..")
        listOf("social.ts", "party.ts").joinToString("\n") { File(root, "packages/protocol/src/$it").readText() }
            .replace(Regex("""/\*[\s\S]*?\*/"""), "")
            .replace(Regex("""//[^\n]*"""), "")
    }

    /** Champs de premier niveau d'une interface TypeScript (`nom?: type;`), extensions (`extends X`) comprises. */
    private fun tsFields(name: String): Set<String> {
        val m = Regex("""export interface $name(?:\s+extends\s+([\w, ]+))?\s*\{""").find(protocol) ?: error("interface $name absente de packages/protocol")
        var depth = 1
        var i = m.range.last + 1
        val body = StringBuilder()
        while (depth > 0) {
            val c = protocol[i++]
            if (c == '{') depth++
            if (c == '}') depth--
            if (depth == 1 && c != '}') body.append(c) else if (depth == 1) body.append(' ')
        }
        val own = Regex("""(?m)^\s*(\w+)\??\s*:""").findAll(body).map { it.groupValues[1] }.toSet()
        val parents = m.groupValues[1].split(',').map { it.trim() }.filter { it.isNotEmpty() }.flatMap { tsFields(it) }
        return own + parents
    }

    private fun <T> drift(ts: String, ser: KSerializer<T>, notRead: Set<String> = emptySet()) {
        val d = ser.descriptor
        val kt = (0 until d.elementsCount).map { d.getElementName(it) }.toSet()
        val fields = tsFields(ts)
        assertEquals(emptySet(), fields - kt - notRead, "$ts : champs du protocole absents de ${d.serialName}")
        assertEquals(emptySet(), kt - fields, "${d.serialName} : champs inconnus du protocole ($ts)")
    }

    @Test
    fun lesDtoSuiventPackagesProtocol() {
        drift("Handle", HandleDto.serializer())
        drift("CustomStatus", CustomStatusDto.serializer())
        drift("Watching", WatchingDto.serializer())
        drift("FriendView", FriendViewDto.serializer())
        drift("FriendRequest", FriendRequestDto.serializer())
        drift("FriendsResponse", FriendsResponseDto.serializer())
        drift("SocialMe", SocialMeDto.serializer())
        drift("ProfileBanner", ProfileBannerDto.serializer())
        drift("ProfileFavorite", ProfileFavoriteDto.serializer())
        drift("ProfileStats", ProfileStatsDto.serializer())
        drift("SocialProfile", SocialProfileDto.serializer())
        drift("MediaRef", MediaRefDto.serializer())
        drift("TitleRef", TitleRefDto.serializer())
        drift("PartyRef", PartyRefDto.serializer())
        drift("Reaction", ReactionDto.serializer())
        drift("Message", MessageDto.serializer(), notRead = setOf("context", "moment", "poll"))
        drift("GroupInfo", GroupInfoDto.serializer())
        drift("NoteAuthor", NoteAuthorDto.serializer())
        drift("FriendNote", FriendNoteDto.serializer())
        drift("HistoryItem", HistoryItemDto.serializer())
        drift("ActivityMedia", ActivityMediaDto.serializer())
        drift("ActivityItem", ActivityItemDto.serializer())
        drift("HomeMedia", HomeMediaDto.serializer())
        drift("HomeWatchingItem", HomeWatchingItemDto.serializer())
        drift("HomeWatchingResponse", HomeWatchingDto.serializer())
        drift("EveningRecurrence", EveningRecurrenceDto.serializer())
        drift("EveningGuest", EveningGuestDto.serializer())
        drift("Evening", EveningDto.serializer())
        drift("EveningPage", EveningPageDto.serializer())
        drift("CreateEveningBody", CreateEveningDto.serializer())
        drift("EveningResponseBody", EveningResponseWriteDto.serializer())
        drift("PartyListItem", PartyListItemDto.serializer())
        drift("JoinTicket", JoinTicketDto.serializer())
        drift("PartyInvite", PartyInviteDto.serializer())
        drift("PartyMedia", PartyMediaDto.serializer())
        drift("Fingerprint", FingerprintDto.serializer())
        drift("PlaybackState", PlaybackStateDto.serializer())
        drift("Participant", ParticipantDto.serializer())
        drift("ChatLine", ChatLineDto.serializer())
        drift("PartySettings", PartySettingsDto.serializer())
        drift("RoomInfo", RoomInfoDto.serializer())
    }

    @Test
    fun lesTramesDuSalonUtilisentLesTypesDuProtocole() {
        val server = Regex("""\{\s*t:\s*'(\w+)'""").findAll(protocol.substringAfter("export type ServerMessage")).map { it.groupValues[1] }.toSet()
        // Trames lues par l'app native (les autres, vote, signalements, signalisation WebRTC, sont ignorées sans erreur).
        val read = setOf("welcome", "pong", "state", "media", "join", "leave", "chat", "react", "settings", "prep", "countdown", "event", "muted", "host", "removed", "wait", "error", "ended")
        assertTrue(server.containsAll(read), "trames inconnues du protocole : ${read - server}")
        val client = Regex("""\{\s*t:\s*'(\w+)'""").findAll(protocol.substringAfter("export type ClientMessage").substringBefore("export interface RtcRelay")).map { it.groupValues[1] }.toSet()
        assertTrue(client.containsAll(setOf("ping", "ctl", "chat", "react", "ready", "start")))
    }
}
