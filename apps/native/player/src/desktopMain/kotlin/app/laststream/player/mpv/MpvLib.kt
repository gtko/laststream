package app.laststream.player.mpv

import com.sun.jna.Callback
import com.sun.jna.Library
import com.sun.jna.Pointer
import com.sun.jna.ptr.PointerByReference

/**
 * Binding JNA de l'API client de libmpv (client.h) et de son API de rendu (render.h), version d'API 2.x (mpv ≥ 0.35).
 * Seules les fonctions utilisées par le lecteur sont déclarées. Les chaînes passent en UTF-8 (option posée au chargement,
 * voir [MpvLoader]) : sans elle, JNA prendrait l'encodage du système (cp1252 sous Windows) et casserait les URL accentuées.
 */
@Suppress("FunctionName", "LocalVariableName")
internal interface MpvLib : Library {
    fun mpv_client_api_version(): Long
    fun mpv_error_string(error: Int): String?
    fun mpv_free(data: Pointer?)

    fun mpv_create(): Pointer?
    fun mpv_initialize(ctx: Pointer): Int
    fun mpv_terminate_destroy(ctx: Pointer)
    fun mpv_wakeup(ctx: Pointer)
    fun mpv_request_log_messages(ctx: Pointer, minLevel: String): Int

    fun mpv_set_option_string(ctx: Pointer, name: String, data: String): Int
    fun mpv_set_property_string(ctx: Pointer, name: String, data: String): Int
    fun mpv_set_property_async(ctx: Pointer, replyUserdata: Long, name: String, format: Int, data: Pointer): Int
    fun mpv_get_property(ctx: Pointer, name: String, format: Int, data: Pointer): Int
    fun mpv_get_property_string(ctx: Pointer, name: String): Pointer?

    /** `args` : tableau de chaînes terminé par null (char**). */
    fun mpv_command(ctx: Pointer, args: Array<String?>): Int
    fun mpv_command_async(ctx: Pointer, replyUserdata: Long, args: Array<String?>): Int
    fun mpv_observe_property(ctx: Pointer, replyUserdata: Long, name: String, format: Int): Int

    /** Renvoie un `mpv_event*` qui reste valide jusqu'au prochain appel de mpv_wait_event sur ce fil. */
    fun mpv_wait_event(ctx: Pointer, timeout: Double): Pointer

    // API de rendu (render.h)
    fun mpv_render_context_create(res: PointerByReference, mpv: Pointer, params: Pointer): Int
    fun mpv_render_context_set_update_callback(ctx: Pointer, callback: MpvUpdateCallback?, callbackCtx: Pointer?)
    fun mpv_render_context_update(ctx: Pointer): Long
    fun mpv_render_context_render(ctx: Pointer, params: Pointer): Int
    fun mpv_render_context_report_swap(ctx: Pointer)
    fun mpv_render_context_free(ctx: Pointer)
}

/** `void (*mpv_render_update_fn)(void *cb_ctx)` : appelé par un fil interne de mpv, sans droit d'appeler l'API mpv. */
internal fun interface MpvUpdateCallback : Callback {
    fun invoke(callbackCtx: Pointer?)
}

/** `void *(*get_proc_address)(void *ctx, const char *name)` : résout les fonctions OpenGL pour libmpv GPU. */
internal fun interface MpvGetProcAddressCallback : Callback {
    fun invoke(ctx: Pointer?, name: String): Pointer?
}

/** Constantes de client.h et render.h (vérifiées sur les en-têtes de mpv 0.37). */
internal object Mpv {
    // mpv_format
    const val FORMAT_NONE = 0
    const val FORMAT_STRING = 1
    const val FORMAT_FLAG = 3
    const val FORMAT_INT64 = 4
    const val FORMAT_DOUBLE = 5

    // mpv_event_id
    const val EVENT_NONE = 0
    const val EVENT_SHUTDOWN = 1
    const val EVENT_LOG_MESSAGE = 2
    const val EVENT_COMMAND_REPLY = 5
    const val EVENT_START_FILE = 6
    const val EVENT_END_FILE = 7
    const val EVENT_FILE_LOADED = 8
    const val EVENT_VIDEO_RECONFIG = 17
    const val EVENT_PLAYBACK_RESTART = 21
    const val EVENT_PROPERTY_CHANGE = 22

    // mpv_end_file_reason
    const val END_FILE_EOF = 0
    const val END_FILE_STOP = 2
    const val END_FILE_QUIT = 3
    const val END_FILE_ERROR = 4

    // mpv_render_param_type
    const val RENDER_PARAM_INVALID = 0
    const val RENDER_PARAM_API_TYPE = 1
    const val RENDER_PARAM_OPENGL_INIT_PARAMS = 2
    const val RENDER_PARAM_OPENGL_FBO = 3
    const val RENDER_PARAM_FLIP_Y = 4
    const val RENDER_PARAM_BLOCK_FOR_TARGET_TIME = 12
    const val RENDER_PARAM_SKIP_RENDERING = 13
    const val RENDER_PARAM_SW_SIZE = 17
    const val RENDER_PARAM_SW_FORMAT = 18
    const val RENDER_PARAM_SW_STRIDE = 19
    const val RENDER_PARAM_SW_POINTER = 20

    const val RENDER_API_TYPE_OPENGL = "opengl"
    const val RENDER_API_TYPE_SW = "sw"
    const val RENDER_UPDATE_FRAME = 1L

    /** Version d'API minimale : 2.0 (mpv 0.35), où `mpv_terminate_destroy` et l'API de rendu logicielle existent. */
    const val MIN_API_VERSION = 2L shl 16
}
