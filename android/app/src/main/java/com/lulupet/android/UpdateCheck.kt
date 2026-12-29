package com.lulupet.android

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * 新版本提醒 + 一键更新的入口（下载、检查、安装在 Updater.kt）：先问我们自己域名上的下载镜像
 * （app.richzlulupet.com/dl/latest.json，国内能连，6 秒超时），连不上再问 GitHub 最新的 release 是哪个版本，
 * 比当前新就在 设置 →「📱 Android」里显示「有新版本 vX · 去下载」，并弹一次通知（每个新版本只弹一次）。
 * 通知和设置里都有「更新」：App 自己下载并检查，再调起系统安装界面。保底的「手动下载」是固定的下载页
 * （app.richzlulupet.com/download：国内走镜像，镜像没开时退回 GitHub 上最新 release 的 LuluPet-Android.apk）。
 *
 * 只在正式版里查；debug 版只在 adb 给了 `--es devUpdateUrl http://127.0.0.1:P/…`（返回 {"tag_name": "v9.9.9"}）时查。
 * 打开的永远是下面固定的地址，不用返回内容里的链接。
 * SharedPreferences "lulu"：updateLatest（查到的最新版本）、updateNotified（弹过通知的版本）。
 */
object UpdateCheck {
    private const val TAG = "LuluUpdate"
    private const val REPO = "richardzhuang0412/LuluConnect"
    private const val LATEST_API = "https://api.github.com/repos/$REPO/releases/latest"
    /** 下载页：自动给安卓版的下载按钮，国内走镜像；镜像是空的时候按钮退回 GITHUB_APK_URL。 */
    const val DOWNLOAD_URL = "https://app.richzlulupet.com/download"
    const val GITHUB_APK_URL = "https://github.com/$REPO/releases/latest/download/LuluPet-Android.apk"
    private const val MIRROR_LATEST = "https://app.richzlulupet.com/dl/latest.json"
    private const val MIRROR_TIMEOUT_MS = 6_000
    private const val FIRST_DELAY_S = 20L
    private const val EVERY_S = 6 * 3600L
    private const val NOTIFICATION_ID = 7

    private var started = false
    private fun prefs(c: Context) = c.getSharedPreferences("lulu", Context.MODE_PRIVATE)

    fun parse(v: String?): IntArray? {
        val m = Regex("^v?(\\d+)\\.(\\d+)\\.(\\d+)$").find(v?.trim() ?: return null) ?: return null
        return IntArray(3) { m.groupValues[it + 1].toIntOrNull() ?: return null }
    }

    fun isNewer(latest: String?, current: String?): Boolean {
        val a = parse(latest) ?: return false
        val b = parse(current) ?: return false
        for (i in 0..2) if (a[i] != b[i]) return a[i] > b[i]
        return false
    }

    /** 查到的、比装着的新的版本（装上新版以后自然变回 null）。 */
    fun latest(c: Context): String? = prefs(c).getString("updateLatest", null)?.takeIf { isNewer(it, BuildConfig.VERSION_NAME) }

    /** 保底：浏览器打开下载页，手动下载安装。 */
    fun openDownload() = Engine.openExternal(DOWNLOAD_URL)

    /** 进程起来时调一次（LuluApp）：20 秒后查第一次，之后每 6 小时。 */
    @Synchronized
    fun start(c: Context) {
        if (started) return
        started = true
        try { Updater.cleanup(c.applicationContext) } catch (e: Exception) { Log.w(TAG, "cleanup", e) }
        Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "lulu-update").apply { isDaemon = true } }
            .scheduleWithFixedDelay({ check(c.applicationContext) }, FIRST_DELAY_S, EVERY_S, TimeUnit.SECONDS)
    }

    /** 查到的最新版本的安装包大小 / sha256（镜像的 latest.json 或 GitHub 的 asset 信息给的；没给就是 null，更新时只查签名）。 */
    fun expectedSha(c: Context, ver: String): String? =
        prefs(c).takeIf { it.getString("updateShaVer", null) == ver }?.getString("updateSha", null)?.let { UpdateLogic.normalizeSha(it) }
    fun expectedSize(c: Context, ver: String): Long? =
        prefs(c).takeIf { it.getString("updateShaVer", null) == ver }?.getLong("updateSize", 0)?.takeIf { it > 0 }

    /** GET `url` → JSON object; null on any failure (HTTP error, timeout, bad JSON). */
    private fun fetchJson(url: String, timeoutMs: Int): JSONObject? = try {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = timeoutMs; readTimeout = timeoutMs; useCaches = false
            setRequestProperty("Accept", "application/json")
            setRequestProperty("User-Agent", "LuluPet-Android")
        }
        try {
            if (conn.responseCode != 200) { Log.w(TAG, "HTTP ${conn.responseCode} from ${URL(url).host}"); null }
            else JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally { conn.disconnect() }
    } catch (e: Exception) {
        Log.w(TAG, "检查新版本失败（${URL(url).host}）: ${e.message}")
        null
    }

    /**
     * 镜像答的版本只有比我现在的新才算数；否则（镜像可能落后：发版时没传成功）还要问 GitHub（失败就忽略），取较高的。
     * `github` 是个函数，镜像已经够新时不会去问。
     */
    fun pickLatest(mirror: String?, github: () -> String?, current: String?): String? {
        val m = mirror?.trim()?.removePrefix("v")?.takeIf { it.isNotEmpty() }
        if (m != null && isNewer(m, current)) return m
        val g = github()?.trim()?.removePrefix("v")?.takeIf { it.isNotEmpty() }
        if (m == null) return g
        if (g == null) return m
        return if (isNewer(m, g)) m else g
    }

    /** 从一个「assets」对象里取 LuluPet-Android.apk 的 {size, sha256}（镜像 latest.json：assets 是 {名字: {size, sha256}}）。 */
    private fun mirrorAsset(j: JSONObject?): Pair<Long, String?>? =
        j?.optJSONObject("assets")?.optJSONObject(UpdateLogic.ASSET)?.let { it.optLong("size", 0) to it.optString("sha256").takeIf { s -> s.isNotBlank() } }

    /** GitHub release：assets 是数组，每项有 name / size / digest（"sha256:…"，新版 API 才有）。 */
    private fun githubAsset(j: JSONObject?): Pair<Long, String?>? {
        val arr = j?.optJSONArray("assets") ?: return null
        for (i in 0 until arr.length()) {
            val a = arr.optJSONObject(i) ?: continue
            if (a.optString("name") == UpdateLogic.ASSET) return a.optLong("size", 0) to a.optString("digest").takeIf { it.isNotBlank() }
        }
        return null
    }

    private fun check(c: Context) {
        try {
            var asset: Pair<Long, String?>? = null
            val tag: String? = if (BuildConfig.DEBUG) {
                val j = fetchJson(DevConfig.updateUrl(c) ?: return, 15_000)
                asset = mirrorAsset(j) ?: j?.let { it.optLong("size", 0) to it.optString("sha256").takeIf { s -> s.isNotBlank() } }
                j?.optString("tag_name")?.takeIf { it.isNotBlank() }
            } else {
                val mj = fetchJson(MIRROR_LATEST, MIRROR_TIMEOUT_MS)
                val mv = mj?.optString("version")?.takeIf { it.isNotBlank() }
                var gj: JSONObject? = null
                val t = pickLatest(mv, { gj = fetchJson(LATEST_API, 15_000); gj?.optString("tag_name")?.takeIf { it.isNotBlank() } }, BuildConfig.VERSION_NAME)
                // 大小 / sha256 跟着「选中的那个版本」走：镜像选中用镜像的，GitHub 选中用 GitHub 的
                asset = if (t != null && t == mv?.trim()?.removePrefix("v")) mirrorAsset(mj)
                else if (t != null && gj?.optString("tag_name")?.removePrefix("v") == t) githubAsset(gj) else null
                t
            }
            if (tag == null) return
            val latest = tag.trim().removePrefix("v")
            if (!isNewer(latest, BuildConfig.VERSION_NAME)) return
            val p = prefs(c)
            p.edit().putString("updateShaVer", latest).putLong("updateSize", asset?.first ?: 0L)
                .putString("updateSha", UpdateLogic.normalizeSha(asset?.second)).apply()
            if (p.getString("updateLatest", null) != latest) {
                p.edit().putString("updateLatest", latest).apply()
                Log.i(TAG, "有新版本 v$latest（当前 v${BuildConfig.VERSION_NAME}）")
                Engine.main.post { Engine.overlayChanged() }   // 设置页的「📱 Android」重画
            }
            if (p.getString("updateNotified", null) != latest) {
                p.edit().putString("updateNotified", latest).apply()
                notify(c, latest)
            }
        } catch (e: Exception) {
            Log.w(TAG, "检查新版本失败: ${e.message}")
        }
    }

    private fun notify(c: Context, version: String) {
        if (!Notifier.allowed(c)) return
        // 点通知本身：打开 App 并开始更新（App 在前台，装的时候能直接调起安装界面）；按钮「更新」：后台下载
        val open = PendingIntent.getActivity(c, 70, Intent(c, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(Updater.EXTRA_START, true),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val go = PendingIntent.getBroadcast(c, 71, Intent(c, UpdateReceiver::class.java).setAction("lulu.update"), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(c, LuluApp.CH_UPDATES)
            .setSmallIcon(R.drawable.ic_stat_lulu)
            .setColor(0xFFF08A24.toInt())
            .setContentTitle(L10n.text(c, R.string.update_new_title))
            .setContentText(L10n.text(c, R.string.update_new_text, version))
            .setContentIntent(open)
            .addAction(0, L10n.text(c, R.string.update_action), go)
            .setAutoCancel(true)
            .build()
        try { NotificationManagerCompat.from(c).notify(NOTIFICATION_ID, n) } catch (e: SecurityException) { Log.w(TAG, "notify", e) }
    }
}
