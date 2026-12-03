package com.laststream.app.player

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class KaraokeLogicTest {
    private fun cue(s: Double, e: Double, vararg w: String) = KaraokeCue(s, e, w.toList(), KaraokeLogic.spread(w.size, s, e), false)

    @Test fun cuesAreReadAndBadOnesSkipped() {
        val list = KaraokeLogic.applyPatch(
            emptyList(),
            JSONObject(
                """{"cues":[
                {"s":1,"e":3,"w":["Hello","there"],"t":[1,1.8,2,2.9],"p":true},
                {"s":4,"e":5,"w":["Hi"]},
                {"s":6,"e":5,"w":["bad"]},
                {"s":7,"e":8,"w":[]}]}""",
            ),
        )
        assertEquals(2, list.size)
        assertTrue(list[0].precise)
        assertArrayEquals(doubleArrayOf(1.0, 1.8, 2.0, 2.9), list[0].times, 1e-9)
        // Sans heures : mots étalés sur la réplique.
        assertArrayEquals(doubleArrayOf(4.0, 5.0), list[1].times, 1e-9)
    }

    @Test fun patchesReplaceFromIndex() {
        val base = listOf(cue(0.0, 1.0, "a"), cue(2.0, 3.0, "b"), cue(4.0, 5.0, "c"))
        val out = KaraokeLogic.applyPatch(base, JSONObject("""{"from":1,"cues":[{"s":2,"e":3,"w":["b"],"t":[2.2,2.8],"p":true},{"s":4,"e":5,"w":["c"],"t":[4,4.5]}]}"""))
        assertEquals(3, out.size)
        assertEquals("a", out[0].words[0])
        assertTrue(out[1].precise)
        assertArrayEquals(doubleArrayOf(4.0, 4.5), out[2].times, 1e-9)
        // Bad cue in a patch keeps the old one.
        val kept = KaraokeLogic.applyPatch(base, JSONObject("""{"from":2,"cues":[{"s":9}]}"""))
        assertEquals(base[2], kept[2])
    }

    @Test fun cueAtFindsShownCue() {
        val cues = listOf(cue(1.0, 3.0, "a"), cue(4.0, 6.0, "b"), cue(5.5, 7.0, "c"))
        assertEquals(-1, KaraokeLogic.cueAt(cues, 0.5))
        assertEquals(0, KaraokeLogic.cueAt(cues, 2.0))
        assertEquals(-1, KaraokeLogic.cueAt(cues, 3.5))
        assertEquals(1, KaraokeLogic.cueAt(cues, 5.0))
        assertEquals(2, KaraokeLogic.cueAt(cues, 6.5))
        assertEquals(-1, KaraokeLogic.cueAt(emptyList(), 1.0))
    }

    @Test fun wordStatesFollowThePage() {
        val t = doubleArrayOf(0.0, 1.0, 1.2, 2.0, 3.0, 4.0)
        val a = KaraokeLogic.wordStates(t, 0.5)
        assertEquals(0.5 / 1.2, a[0], 1e-9)
        assertEquals(0.0, a[1], 0.0)
        assertArrayEquals(doubleArrayOf(-1.0, -1.0, 0.0), KaraokeLogic.wordStates(t, 2.7), 0.0)
        assertArrayEquals(doubleArrayOf(-1.0, -1.0, -1.0), KaraokeLogic.wordStates(t, 5.0), 0.0)
    }

    @Test fun layoutAndTouchedWord() {
        val (text, ranges) = KaraokeLogic.layout(listOf("I", "never", "went"))
        assertEquals("I never went", text)
        assertEquals(1, KaraokeLogic.wordAt(ranges, 3))
        assertEquals(-1, KaraokeLogic.wordAt(ranges, 1))
        assertEquals(2, KaraokeLogic.wordAt(ranges, 11))
        assertEquals(-1, KaraokeLogic.wordAt(ranges, 12))
    }

    @Test fun delayShiftsSubtitleTime() {
        assertEquals(9.5, KaraokeLogic.subtitleTime(10.0, 500), 1e-9)
        assertEquals(10.25, KaraokeLogic.subtitleTime(10.0, -250), 1e-9)
    }

    @Test fun wordInfoIsRead() {
        val i = KaraokeLogic.parseWordInfo(JSONObject("""{"cue":3,"word":1,"title":"house","lang":"en","senses":["Nom · Maison",""],"note":"La maison","added":true}"""))
        assertNotNull(i)
        assertEquals(listOf("Nom · Maison"), i!!.senses)
        assertTrue(i.added)
        assertFalse(i.busy)
        assertNull(KaraokeLogic.parseWordInfo(JSONObject("""{"word":1}""")))
    }

    @Test fun clockSmoothsSteps() {
        val c = KaraokeClock()
        assertEquals(10.0, c.now(10.0, true, 1.0, 1000), 1e-9)
        assertEquals(10.2, c.now(10.0, true, 1.0, 1200), 1e-9)
        assertEquals(10.5, c.now(10.0, true, 1.0, 3000), 1e-9) // 0,5 s au plus entre deux paliers
        assertEquals(10.5, c.now(10.3, true, 1.0, 3010), 1e-9) // petit recul ignoré
        assertEquals(2.0, c.now(2.0, false, 1.0, 3020), 1e-9) // saut en arrière
    }

    @Test
    fun colorsAndStyle() {
        val c = KaraokeLogic.parseCue(JSONObject("""{"s":1,"e":2,"w":["- LÉA :","Viens"],"t":[1,1.4,1.4,2],"p":true,"k":[2,2]}"""))!!
        assertEquals(KaraokeLogic.PALETTE[2], KaraokeLogic.colorOf(c, 1, 7))
        val plain = KaraokeLogic.parseCue(JSONObject("""{"s":1,"e":2,"w":["a","b"],"k":[1]}"""))!!
        assertEquals(null, plain.colors) // longueur fausse : pas de couleurs
        assertEquals(7, KaraokeLogic.colorOf(plain, 0, 7))
        assertEquals("pill", KaraokeLogic.parseStyle("pill"))
        assertEquals("sweep", KaraokeLogic.parseStyle("on"))
    }
}
