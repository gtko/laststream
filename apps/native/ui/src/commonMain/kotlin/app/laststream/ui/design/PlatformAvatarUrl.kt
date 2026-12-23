package app.laststream.ui.design

/** Adapte une URL d'avatar pour le décodeur d'images disponible sur la plateforme (PNG DiceBear sur Android). */
internal expect fun platformAvatarUrl(url: String): String
