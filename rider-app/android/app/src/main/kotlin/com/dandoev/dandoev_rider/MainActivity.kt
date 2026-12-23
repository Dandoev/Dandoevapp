package com.dandoev.dandoev_rider

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

// FragmentActivity: needed by local_auth for fingerprint / face unlock.
class MainActivity : FlutterFragmentActivity() {
    private var channel: MethodChannel? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createAlertsChannel()
    }

    /**
     * "com.dandoev.rider/notify": Android doesn't show a push notification while the app is
     * open (Firebase hands it to the app instead), so the app asks for one here.
     *   show {title, body} -> true if posted (false: notifications are off for the app)
     * Tapping it calls "openAlerts" back in the app.
     */
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.dandoev.rider/notify").also {
            it.setMethodCallHandler { call, result ->
                when (call.method) {
                    "show" -> result.success(show(call.argument<String>("title") ?: "DandoEv", call.argument<String>("body") ?: ""))
                    else -> result.notImplemented()
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.getBooleanExtra(EXTRA_OPEN_ALERTS, false)) channel?.invokeMethod("openAlerts", null)
    }

    private fun show(title: String, body: String): Boolean {
        val manager = getSystemService(NotificationManager::class.java) ?: return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !manager.areNotificationsEnabled()) return false
        val tap = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).putExtra(EXTRA_OPEN_ALERTS, true).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, ALERTS_CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
        builder.setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(getColor(R.color.notification_accent))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(tap)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            @Suppress("DEPRECATION")
            builder.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL)
        }
        manager.notify((System.currentTimeMillis() % Int.MAX_VALUE).toInt(), builder.build())
        return true
    }

    /**
     * Rider alerts arrive on channel "default" (the backend's FCM messages name it;
     * see src/lib/native-push.ts). Creating it here gives it a clear name in the
     * phone's settings and high importance, so road and security alerts pop up.
     */
    private fun createAlertsChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(ALERTS_CHANNEL) != null) return
        val channel = NotificationChannel(ALERTS_CHANNEL, "Alerts", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Road hazards near your bike, bike security and swap receipts"
        }
        manager.createNotificationChannel(channel)
    }

    private companion object {
        const val ALERTS_CHANNEL = "default"
        const val EXTRA_OPEN_ALERTS = "open_alerts"
    }
}
