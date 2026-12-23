package com.dandoev.dandoev_rider

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterFragmentActivity

// FragmentActivity: needed by local_auth for fingerprint / face unlock.
class MainActivity : FlutterFragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createAlertsChannel()
    }

    /**
     * Rider alerts arrive on channel "default" (the backend's FCM messages name it;
     * see src/lib/native-push.ts). Creating it here gives it a clear name in the
     * phone's settings and high importance, so road and security alerts pop up.
     */
    private fun createAlertsChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel("default") != null) return
        val channel = NotificationChannel("default", "Alerts", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Road hazards near your bike, bike security and swap receipts"
        }
        manager.createNotificationChannel(channel)
    }
}
