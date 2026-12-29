package com.lulupet.android

import android.app.Activity
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Bundle
import android.webkit.WebView

/** 进程级：通知渠道、当前在前台的 Activity（网页的 confirm / prompt 弹在它上面）。 */
class LuluApp : Application() {
    override fun onCreate() {
        super.onCreate()
        instance = this
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        createChannels()
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityResumed(a: Activity) { resumed = a }
            override fun onActivityPaused(a: Activity) { if (resumed === a) resumed = null }
            override fun onActivityCreated(a: Activity, b: Bundle?) {}
            override fun onActivityStarted(a: Activity) {}
            override fun onActivityStopped(a: Activity) {}
            override fun onActivitySaveInstanceState(a: Activity, b: Bundle) {}
            override fun onActivityDestroyed(a: Activity) {}
        })
        UpdateCheck.start(this)
    }

    /** 通知渠道（名字和说明跟着 App 的语言；同一个 id 再建一次只改名字）。 */
    fun createChannels() {
        fun channel(id: String, name: Int, desc: Int, importance: Int) =
            NotificationChannel(id, L10n.text(this, name), importance).apply { description = L10n.text(this@LuluApp, desc) }
        getSystemService(NotificationManager::class.java).createNotificationChannels(listOf(
            channel(CH_STATUS, R.string.channel_status, R.string.channel_status_desc, NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
            channel(CH_MESSAGES, R.string.channel_messages, R.string.channel_messages_desc, NotificationManager.IMPORTANCE_HIGH),
            channel(CH_REMINDERS, R.string.channel_reminders, R.string.channel_reminders_desc, NotificationManager.IMPORTANCE_HIGH),
            channel(CH_UPDATES, R.string.channel_updates, R.string.channel_updates_desc, NotificationManager.IMPORTANCE_DEFAULT),
        ))
    }

    companion object {
        const val CH_STATUS = "status"
        const val CH_MESSAGES = "messages"
        const val CH_REMINDERS = "reminders"
        const val CH_UPDATES = "updates"
        lateinit var instance: LuluApp
            private set
        /** 在前台的 Activity（没有就是 null）。 */
        @Volatile var resumed: Activity? = null
    }
}
