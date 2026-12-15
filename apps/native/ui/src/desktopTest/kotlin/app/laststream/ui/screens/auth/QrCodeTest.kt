package app.laststream.ui.screens.auth

import java.security.MessageDigest
import kotlin.test.Test
import kotlin.test.assertEquals

/** Le QR de connexion TV est identique, module pour module, à celui du web (apps/web/src/ui/qrcode.ts). */
class QrCodeTest {
    private fun dump(text: String) = QrCode.matrix(text).joinToString("\n") { r -> r.joinToString("") { if (it) "1" else "0" } }
    private fun sha(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    @Test
    fun hello() = assertEquals(
        """
        111111100110001111111
        100000100110001000001
        101110100100101011101
        101110100011001011101
        101110100110101011101
        100000101001101000001
        111111101010101111111
        000000000001100000000
        100101101100010100000
        001011000010001000011
        000110111100110001101
        111011001001000001011
        011010110010101010000
        000000001101000110101
        111111100010010101110
        100000101011110110000
        101110100001001110001
        101110101101000101111
        101110100110100010101
        100000100110011000000
        111111101111100101010
        """.trimIndent(),
        dump("hello"),
    )

    // Empreintes des matrices produites par qrMatrix() du web (versions 4 et 7).
    @Test
    fun lienDeConnexion() = assertEquals("6cb33974428d83865af36b4d2f6262d92d9381b951219f16e49a76381be12c83", sha(dump("https://app.laststream.app/#/link?c=DEMO42")))

    @Test
    fun lienLong() = assertEquals("135127a19685c32c019cac451bbbaea174c8ba9f80a7f377fc8721828191c709", sha(dump("https://laststream.example.com/#/link?c=ABCD1234&x=" + "y".repeat(60))))
}
