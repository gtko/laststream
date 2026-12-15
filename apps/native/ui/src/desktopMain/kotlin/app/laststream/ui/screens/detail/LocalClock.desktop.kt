package app.laststream.ui.screens.detail

import java.util.TimeZone

internal actual fun utcOffsetMinutes(epochMs: Long): Int = TimeZone.getDefault().getOffset(epochMs) / 60_000
