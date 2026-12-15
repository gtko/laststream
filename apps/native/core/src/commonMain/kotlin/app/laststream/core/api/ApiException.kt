package app.laststream.core.api

/**
 * Erreur d'un appel à l'API Laststream ou à une extension. `code` reprend le code d'erreur du serveur (`invalid_credentials`,
 * `pin_required`, `code_expired`…) ; codes locaux : `network` (injoignable ou délai dépassé), `invalid_response` (corps
 * illisible), `not_signed_in`, `no_profile`, `not_configured`. `status` vaut 0 hors réponse HTTP.
 */
class ApiException(
    val code: String,
    val status: Int = 0,
    val retryAfterSec: Int? = null,
    cause: Throwable? = null,
) : Exception(code, cause) {
    /** Session refusée par le serveur (jeton expiré ou révoqué). */
    val isUnauthorized: Boolean get() = status == 401 && code == "unauthorized"

    companion object {
        const val NETWORK = "network"
        const val INVALID_RESPONSE = "invalid_response"
        const val NOT_SIGNED_IN = "not_signed_in"
        const val NO_PROFILE = "no_profile"
        const val PIN_REQUIRED = "pin_required"
    }
}
