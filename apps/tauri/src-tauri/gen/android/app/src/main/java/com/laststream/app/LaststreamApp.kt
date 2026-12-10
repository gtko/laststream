package com.laststream.app

import android.app.Application
import com.laststream.app.push.PushSetup

/**
 * Application : initialise Firebase (notifications push, LAST-1701) dès le démarrage du processus, y compris quand FCM le
 * réveille pour un message alors que l'app est fermée. Sans configuration gardée (push jamais activé), rien n'est fait.
 */
class LaststreamApp : Application() {
    override fun onCreate() {
        super.onCreate()
        PushSetup.ensure(this)
    }
}
