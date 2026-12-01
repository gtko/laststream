package com.laststream.app.player

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WhoLogicTest {
    @Test fun imagesAreReducedButNeverEnlarged() {
        assertEquals(960 to 540, WhoLogic.scaledSize(1920, 1080))
        assertEquals(640 to 360, WhoLogic.scaledSize(640, 360))
        assertEquals(0 to 0, WhoLogic.scaledSize(0, 100))
    }

    @Test fun resultsAreReadAndBadFacesSkipped() {
        val r = WhoLogic.parseResult(
            JSONObject(
                """{"id":3,"message":"2 acteurs reconnus","faces":[
                {"x":0.1,"y":0.2,"w":0.1,"h":0.15,"name":"Jim Parsons","role":"dans le rôle de Sheldon","personId":"5"},
                {"x":0.5,"y":0.2,"w":0.1,"h":0.15,"name":"","role":"","personId":""},
                {"x":0.5,"y":0.2,"w":0,"h":0.15},
                {"y":0.2,"w":0.1,"h":0.15}]}""",
            ),
        )!!
        assertEquals(3, r.id)
        assertEquals("2 acteurs reconnus", r.message)
        assertEquals(2, r.faces.size)
        assertTrue(r.faces[0].named)
        assertFalse(r.faces[1].named)
        assertNull(WhoLogic.parseResult(JSONObject("{}")))
    }

    @Test fun boxesFollowTheVideoSurface() {
        val f = WhoFace(0.25, 0.5, 0.1, 0.2, "A", "", "1")
        // Surface de 1000×500 posée à (100, 50).
        assertArrayEquals(intArrayOf(350, 300, 100, 100), WhoLogic.boxOnView(f, 100, 50, 1000, 500))
        assertTrue(WhoLogic.labelAbove(WhoFace(0.4, 0.6, 0.1, 0.2, "A", "", "1")))
        assertFalse(WhoLogic.labelAbove(f))
    }
}
