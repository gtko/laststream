package app.laststream.ui.screens.player

import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.double
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SubtitleLogicTest {
    private val props = PropTestConfig(seed = 20261215L, iterations = 300)
    private val srt = "﻿1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>- Bonjour</i>\r\n- Salut !\r\n\r\n2\n00:00:05,000 --> 00:00:04,000\nà l'envers\n\n3\n00:01:02.5 --> 00:01:05.000\nJOHN: Où est l'été ?\n\nbloc sans heure\n"

    @Test
    fun lectureSrtEtVtt() {
        val cues = SubtitleText.parse(srt)
        assertEquals(2, cues.size)
        assertEquals(Cue(1.0, 3.5, "<i>- Bonjour</i>\n- Salut !"), cues[0])
        assertEquals(62.5, cues[1].start)
        assertEquals(1, SubtitleText.parse("WEBVTT\n\n01:00:00.000 --> 01:00:01.000 align:start\nHé\n").size)
        assertNull(SubtitleText.seconds("pas d'heure"))
    }

    @Test
    fun nettoyageEtCitations() {
        assertEquals("Bonjour Salut !", SubtitleText.clean("<i>- Bonjour</i>\n- Salut !"))
        assertEquals("Où est l'été ?", SubtitleText.clean("JOHN: Où est l'été ?"))
        assertTrue(SubtitleText.isSoundOnly("[Musique]"))
        assertTrue(SubtitleText.isSoundOnly("♪ ♪"))
        val long = "Une phrase vraiment très longue qui continue encore et encore pour dépasser soixante-dix caractères sans doute"
        assertTrue(SubtitleText.shortQuote(long).endsWith("…") && SubtitleText.shortQuote(long).length <= 71)
        assertEquals("court", SubtitleText.shortQuote("(rires) court"))
    }

    @Test
    fun repliqueALInstant() {
        val cues = SubtitleText.parse(srt)
        assertEquals(cues[0], SubtitleText.at(cues, 2.0))
        assertNull(SubtitleText.at(cues, 4.0))
        assertEquals(cues[1], SubtitleText.at(cues, 63.0))
        assertNull(SubtitleText.at(emptyList(), 1.0))
    }

    @Test
    fun synchro() {
        assertEquals(12.0, SubSync.videoTime(10.0, 2.0, 1.0))
        assertEquals(10.0, SubSync.subtitleTime(12.0, 2.0, 1.0))
        assertEquals(10.0, SubSync.subtitleTime(12.0, 2.0, 0.0))
        assertEquals(-1.5, SubSync.offsetToAlign(11.5, 10.0, 1.0))
        assertEquals(0.3, SubSync.nudge(0.2, 1))
        assertEquals(600.0, SubSync.nudge(599.95, 10))
        assertEquals("+1,5 s", SubSync.label(1.5, true))
        assertEquals("−0.3 s", SubSync.label(-0.3, false))
        assertEquals("0 s", SubSync.label(0.01, true))
        assertEquals("+2 s", SubSync.label(2.0, true))
    }

    @Test
    fun rechercheDansLesDialogues() {
        val fr = DialogSource(listOf(Cue(10.0, 12.0, "L'hiver vient, Jon."), Cue(100.0, 102.0, "Où est passé l'été ?"), Cue(200.0, 201.0, "[Musique]")), lang = "fr")
        val en = DialogSource(listOf(Cue(11.0, 12.0, "Winter is coming")), offset = 0.5, lang = "en")
        val hits = DialogSearch.find(listOf(fr, en), "hiver")
        assertEquals(listOf(10.0), hits.map { it.time })
        assertEquals("fr", hits[0].lang)
        assertEquals(listOf(100.0), DialogSearch.find(listOf(fr), "ETE pas").map { it.time })
        assertEquals(1, DialogSearch.find(listOf(fr, en), "winter").size)
        assertEquals(emptyList(), DialogSearch.find(listOf(fr), "x"))
        assertEquals(emptyList(), DialogSearch.find(listOf(fr), "musique"))
        assertTrue(DialogSearch.score("l'hiver vient", listOf("hiver", "vient"), "hiver vient") > DialogSearch.score("l'hiver vient", listOf("hiv"), "hiv"))
    }

    @Test
    fun karaoke() {
        val main = DialogSource(listOf(Cue(0.0, 10.0, "un deux trois")))
        val tr = DialogSource(listOf(Cue(0.0, 10.0, "one two three")))
        val start = Karaoke.line(main, tr, 0.0)!!
        assertEquals(listOf("un", "deux", "trois"), start.words)
        assertEquals(0, start.lit)
        assertEquals("one two three", start.translation)
        assertEquals(3, Karaoke.line(main, null, 9.9)!!.lit)
        assertNull(Karaoke.line(main, null, 11.0)?.translation)
        assertNull(Karaoke.line(main, null, 20.0))
        assertEquals(1 to 0f, Karaoke.progress(listOf("ab", "cd"), 0.5))
    }

    @Test
    fun proprietes() = runBlocking<Unit> {
        checkAll(props, Arb.string(0..200)) { text ->
            val cues = SubtitleText.parse(text)
            assertTrue(cues.all { it.end > it.start && it.text.isNotBlank() })
        }
        checkAll(props, Arb.double(-100.0, 100.0, includeNaNs = false), Arb.double(0.5, 2.0, includeNaNs = false), Arb.double(0.0, 5000.0, includeNaNs = false)) { offset, rate, t ->
            val back = SubSync.videoTime(SubSync.subtitleTime(t, offset, rate), offset, rate)
            assertTrue(kotlin.math.abs(back - t) < 1e-6)
            val aligned = SubSync.offsetToAlign(t, t + offset, rate)
            assertTrue(kotlin.math.abs(SubSync.videoTime(t, aligned, rate) - (t + offset)) < 1e-2)
        }
        checkAll(props, Arb.list(Arb.string(1..8), 1..12), Arb.double(0.0, 1.0, includeNaNs = false)) { words, f ->
            val (lit, partial) = Karaoke.progress(words, f)
            assertTrue(lit in 0..words.size && partial in 0f..1f)
        }
        checkAll(props, Arb.double(-700.0, 700.0, includeNaNs = false), Arb.int(-20..20)) { o, steps ->
            assertTrue(SubSync.nudge(o, steps) in -600.0..600.0)
        }
    }
}
