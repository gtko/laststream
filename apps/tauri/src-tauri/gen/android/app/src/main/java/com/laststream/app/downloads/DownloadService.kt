package com.laststream.app.downloads

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class DownloadService : Service() {
    companion object {
        private const val NOTIFICATION_ID = 4120
        private const val UPDATE_INTERVAL_MS = 1_000L
        const val GRACE_MS = 120_000L
        private const val WAKE_TIMEOUT_MS = 6L * 60 * 60 * 1000 + 10 * 60 * 1000
        private val startLock = Any()
        private var started = false
        private var current: DownloadService? = null

        fun ensureStarted(context: Context): Boolean = synchronized(startLock) {
            if (started) return true
            try {
                ContextCompat.startForegroundService(context.applicationContext, Intent(context.applicationContext, DownloadService::class.java))
                started = true
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val graceStop = Runnable { stopIfIdle() }
    private var graceArmed = false
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var lastUpdate = 0L
    private var lastCount = -1
    @Volatile private var lastStartId = 0
    private var stopping = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        synchronized(startLock) { current = this }
        DownloadRunner.shared.setListener { jobs -> main.post { handleState(jobs) } }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        try {
            val notif = build(DownloadRunner.shared.snapshot())
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(NOTIFICATION_ID, notif)
        } catch (_: Exception) {
            synchronized(startLock) { stopping = true; started = false }
            DownloadRunner.shared.cancelAll(DownloadCode.NETWORK)
            stopSelf()
            return START_NOT_STICKY
        }
        handleState(DownloadRunner.shared.snapshot())
        return START_NOT_STICKY
    }

    private fun handleState(jobs: List<JobSnapshot>) {
        if (synchronized(startLock) { stopping }) return
        if (jobs.isEmpty()) {
            if (!graceArmed) {
                graceArmed = true
                main.postDelayed(graceStop, GRACE_MS)
                notify(jobs)
            }
            return
        }
        if (graceArmed) { main.removeCallbacks(graceStop); graceArmed = false }
        acquireLocks()
        val now = System.currentTimeMillis()
        if (jobs.size == lastCount && now - lastUpdate < UPDATE_INTERVAL_MS) return
        lastCount = jobs.size
        lastUpdate = now
        notify(jobs)
    }

    private fun notify(jobs: List<JobSnapshot>) {
        try { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, build(jobs)) } catch (_: Exception) { }
    }

    private fun stopIfIdle() {
        graceArmed = false
        val stop = synchronized(startLock) {
            if (stopping || DownloadRunner.shared.isActive()) return
            if (stopSelfResult(lastStartId)) { stopping = true; started = false; true } else false
        }
        if (stop) {
            releaseLocks()
            stopForeground(STOP_FOREGROUND_REMOVE)
        }
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        synchronized(startLock) { stopping = true; started = false }
        DownloadRunner.shared.cancelAll()
        stopSelf()
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        val unexpected = synchronized(startLock) {
            val mine = current === this
            if (mine) current = null
            val u = mine && !stopping
            if (u) started = false
            u
        }
        if (unexpected && DownloadRunner.shared.isActive()) DownloadRunner.shared.cancelAll()
        releaseLocks()
        super.onDestroy()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < 26) return
        val ch = NotificationChannel(DownloadLogic.CHANNEL_ID, "Téléchargements", NotificationManager.IMPORTANCE_LOW)
        ch.description = "Progression des téléchargements hors ligne"
        ch.setShowBadge(false)
        getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
    }

    private fun build(jobs: List<JobSnapshot>): Notification {
        val c = DownloadLogic.notification(jobs)
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val b = NotificationCompat.Builder(this, DownloadLogic.CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(c.title)
            .setContentText(c.text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        if (jobs.isNotEmpty()) b.setProgress(100, c.percent.coerceAtLeast(0), c.percent < 0)
        if (open != null) b.setContentIntent(open)
        return b.build()
    }

    @Synchronized private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "laststream:downloads").apply { setReferenceCounted(false) }
            }
            if (wakeLock?.isHeld != true) wakeLock?.acquire(WAKE_TIMEOUT_MS)
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                @Suppress("DEPRECATION")
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "laststream:downloads").apply { setReferenceCounted(false) }
            }
            if (wifiLock?.isHeld != true) wifiLock?.acquire()
        } catch (_: Exception) { }
    }

    @Synchronized private fun releaseLocks() {
        try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (_: Exception) { }
        try { if (wifiLock?.isHeld == true) wifiLock?.release() } catch (_: Exception) { }
    }
}
