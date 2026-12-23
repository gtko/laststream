package app.laststream.core.data

import app.laststream.core.api.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Vérifie la résolution des URLs d'avatars (collections serveur, URLs directes et glyphes) sur les modèles sociaux. */
class SocialAvatarMappingTest {
    private val base = "https://api.laststream.app/"

    @Test
    fun profileMapperResoutUrlDirecteEtCollection() {
        assertEquals("https://cdn.example/a.png", ProfileMapper.avatarUrl("https://cdn.example/a.png", base))
        assertEquals("https://api.laststream.app/avatars/i/cinema/fox.webp", ProfileMapper.avatarUrl("col:cinema:fox", base))
        assertNull(ProfileMapper.avatarUrl("col:cinema:fox", ""))
        assertNull(ProfileMapper.avatarUrl("🦊", base))
    }

    @Test
    fun socialEtMessageMappersPropagentLesAvatarsResolus() {
        val h = HandleDto("Camille", "7KQ2")
        val friend = FriendViewDto("f1", h, "#7C5CFF", avatar = "col:cinema:fox").toFriend(base)
        assertEquals("https://api.laststream.app/avatars/i/cinema/fox.webp", friend.avatar)

        val req = FriendRequestDto("r1", h, "#7C5CFF", avatar = "https://img.example/r.webp").toRequest(true, base)
        assertEquals("https://img.example/r.webp", req.avatar)

        val me = SocialMeDto("p1", h, avatarColor = "#7C5CFF", avatar = "🦊").toMe(base)
        assertEquals("🦊", me.avatar)

        val profile = SocialProfileDto("f1", h, "#7C5CFF", avatar = "col:cinema:fox").toProfile(base)
        assertEquals("https://api.laststream.app/avatars/i/cinema/fox.webp", profile.avatar)

        val dm = ConversationDto("dm:f1", pid = "f1", handle = h, avatarColor = "#7C5CFF", avatar = "col:cinema:fox").toConversation("p1", base)
        assertEquals("https://api.laststream.app/avatars/i/cinema/fox.webp", dm.avatar)

        val grp = ConversationDto("g:1", group = GroupInfoDto("1", "Ciné", "f1", listOf(FriendViewDto("f1", h, "#7C5CFF", avatar = "col:cinema:fox")))).toConversation("p1", base)
        assertEquals("https://api.laststream.app/avatars/i/cinema/fox.webp", grp.avatar)

        val act = ActivityItemDto("a1", "f1", h, "#7C5CFF", avatar = "col:cinema:fox", kind = "started", media = ActivityMediaDto("movie", 1, "Sintel")).toActivity(base)
        assertEquals("https://api.laststream.app/avatars/i/cinema/fox.webp", act?.avatar)

        val host = HomeFriendDto("f1", h, "#7C5CFF", avatar = "col:cinema:fox")
        val ev = EveningDto("e1", title = "Soirée", startsAt = 1000L, host = host, guests = listOf(EveningGuestDto(host, "yes"))).toEvening(base)
        assertEquals("https://api.laststream.app/avatars/i/cinema/fox.webp", ev.hostAvatar)
        assertEquals("https://api.laststream.app/avatars/i/cinema/fox.webp", ev.guests.first().avatar)
    }
}
