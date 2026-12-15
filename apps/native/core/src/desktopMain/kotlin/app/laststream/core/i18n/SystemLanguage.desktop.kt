package app.laststream.core.i18n

actual fun systemLanguage(): String = java.util.Locale.getDefault().language.ifBlank { "fr" }
