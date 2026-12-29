package com.lulupet.android

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * 一键更新：点「更新」→ 下载新的 APK（先国内镜像、再 GitHub，断了从断点接着下、每个地址最多试 4 次（中间等 2 / 5 / 10 秒））→ 检查
 * （大小 + sha256 对得上 latest.json、包名是我们的、版本就是要的那个、签名和手机上现在这个 App 的证书一样）
 * → 调起系统安装界面（最后那一下「安装」是 Android 自己的，必须用户点）。
 * 没打开「允许安装未知应用」就先带用户去开，回来接着装。任何一步不对都不装，给出原因并留着「手动下载」。
 *
 * 状态（phase）：idle → downloading → verifying → ready（等装）/ needPermission（等用户去开权限）/ failed。
 * 文件放 cacheDir/updates/，装完（版本号追上了）下次启动自动清掉。
 */
object Updater {
    private const val TAG = "LuluUpdater"
    private const val NOTIF_ID = 8
    const val EXTRA_START = "lulu.update"
    const val EXTRA_INSTALL = "lulu.install"

    @Volatile var phase = "idle"; private set
    @Volatile var percent = -1; private set
    @Volatile var message = ""; private set
    @Volatile private var version: String? = null
    @Volatile private var apk: File? = null
    private var worker: Thread? = null
    private val exec = Executors.newSingleThreadExecutor { r -> Thread(r, "lulu-updater").apply { isDaemon = true } }

    private fun dir(c: Context) = File(c.cacheDir, "updates").apply { mkdirs() }
    private fun prefs(c: Context) = c.getSharedPreferences("lulu", Context.MODE_PRIVATE)
    private fun set(c: Context, p: String, pct: Int = -1, msg: String = "") {
        phase = p; percent = pct; message = msg
        // 进度通知只在「下载中」存在；其他状态（等权限 / 失败 / 下好了）都先收掉，需要的再另发
        if (p != "downloading" && p != "verifying") try { NotificationManagerCompat.from(c).cancel(NOTIF_ID) } catch (e: Exception) { Log.w(TAG, "cancel", e) }
        Engine.main.post { Engine.overlayChanged() }
    }

    fun statusJson(c: Context): org.json.JSONObject = org.json.JSONObject()
        .put("phase", phase).put("percent", percent).put("message", message)

    /** 手机上现在装着的版本号（比较「这个包是不是更新」用）。 */
    @Suppress("DEPRECATION")
    private fun installedCode(c: Context): Long {
        val i = c.packageManager.getPackageInfo(c.packageName, 0)
        return if (Build.VERSION.SDK_INT >= 28) i.longVersionCode else i.versionCode.toLong()
    }

    /** 装完 / 版本追上以后，旧的下载文件清掉。 */
    fun cleanup(c: Context) {
        val latest = UpdateCheck.latest(c)
        dir(c).listFiles()?.forEach { f -> if (!UpdateLogic.keepName(f.name, latest)) f.delete() }
    }

    /** 开始（或接着）下载并安装。已经在下载就不重复；已经下好验过的直接去安装。 */
    @Synchronized
    fun start(c: Context) {
        val ctx = c.applicationContext
        if (!UpdateLogic.canStart(phase)) return
        val ver = UpdateCheck.latest(ctx)
        if (ver == null) { fail(ctx, L10n.text(ctx, R.string.update_none)); return }
        version = ver
        set(ctx, "downloading", 0)
        showProgress(ctx, ver, 0)
        exec.execute {
            UpdateLogic.guarded({
                run(ctx, ver)
                // run 正常返回时一定已经是 ready / failed；万一还卡在下载，当失败处理
                if (UpdateLogic.stuckAfterRun(phase)) fail(ctx, L10n.text(ctx, R.string.update_stalled))
            }, { t -> Log.w(TAG, "update", t); fail(ctx, L10n.text(ctx, R.string.update_error, t.message ?: L10n.text(ctx, R.string.unknown_reason))) })
        }
    }

    private fun fail(c: Context, msg: String) {
        Log.w(TAG, msg)
        set(c, "failed", -1, msg)
        notifyDone(c, L10n.text(c, R.string.update_failed_title), L10n.text(c, R.string.update_failed_text, msg), retry = true)
    }

    private fun run(c: Context, ver: String) {
        val final = File(dir(c), "LuluPet-Android-$ver.apk")
        val expSha = UpdateCheck.expectedSha(c, ver)
        val expSize = UpdateCheck.expectedSize(c, ver)
        // 上次已经下好并验过的：直接用
        if (final.isFile && check(c, final, ver, expSha, expSize) == null) { apk = final; ready(c, ver); return }
        final.delete()
        val urls = UpdateLogic.apkUrls(ver).toMutableList()
        DevConfig.apkUrl(c)?.let { urls.add(0, it) }
        // 半截文件只有一个、所有来源共用（同一个版本的同一个文件，最后还要过 sha256 / 签名）：网络断了留着，下次（自动重试或点「重试」）从断点接着下
        val part = File(dir(c), "LuluPet-Android-$ver.apk.part0")
        dir(c).listFiles()?.forEach { f -> if (f.name.startsWith("LuluPet-Android-$ver.apk.part") && f != part) f.delete() }
        if (UpdateLogic.partTooLarge(part.length(), expSize)) part.delete()
        var failure: UpdateLogic.Failure? = null
        for (url in urls) {
            for (attempt in 1..UpdateLogic.ATTEMPTS_PER_SOURCE) {
                try {
                    set(c, "downloading", UpdateLogic.percent(part.length(), expSize ?: -1L).coerceAtLeast(0))
                    if (!UpdateLogic.partComplete(part.length(), expSize)) download(c, ver, url, part, expSize)
                    set(c, "verifying")
                    val bad = check(c, part, ver, expSha, expSize)
                    if (bad == null) {
                        if (!part.renameTo(final)) throw IllegalStateException("保存安装包失败")   // i18n-ignore: log / installed name
                        apk = final; ready(c, ver); return
                    }
                    part.delete()
                    failure = UpdateLogic.worseFailure(failure, UpdateLogic.Failure(UpdateLogic.FailKind.REJECTED, bad))
                    break   // 这个来源的文件不对，换下一个（不再重试同一个）
                } catch (e: Exception) {
                    Log.w(TAG, "download ${URL(url).host} try $attempt: ${e.message}")
                    if (e is java.io.FileNotFoundException) {   // 镜像里还没有这个版本：直接换 GitHub
                        failure = UpdateLogic.worseFailure(failure, UpdateLogic.Failure(UpdateLogic.FailKind.NOT_FOUND, L10n.text(c, R.string.update_unreachable, URL(url).host)))
                        break
                    }
                    failure = UpdateLogic.worseFailure(failure, UpdateLogic.Failure(UpdateLogic.FailKind.NETWORK, L10n.text(c, R.string.update_unreachable, URL(url).host)))
                    val wait = if (attempt < UpdateLogic.ATTEMPTS_PER_SOURCE) UpdateLogic.retryDelayMs(attempt) else 0L
                    if (wait > 0) try { Thread.sleep(wait) } catch (ie: InterruptedException) { return }
                }
            }
        }
        val kept = part.isFile && part.length() > 0
        val base = failure?.message ?: L10n.text(c, R.string.update_unreachable_plain)
        fail(c, if (kept && failure?.kind != UpdateLogic.FailKind.REJECTED) L10n.text(c, R.string.update_kept, base) else base)
    }

    /** 下载到 part（有就从断点接着）。写满、大小对得上才算完。 */
    private fun download(c: Context, ver: String, url: String, part: File, expSize: Long?) {
        val have = if (part.isFile) part.length() else 0L
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000; readTimeout = 20_000; useCaches = false; instanceFollowRedirects = true
            setRequestProperty("User-Agent", "LuluPet-Android")
            UpdateLogic.rangeHeader(have)?.let { setRequestProperty("Range", it) }
        }
        try {
            val asked = have > 0
            val mode = UpdateLogic.resumeMode(conn.responseCode, asked)
            if (conn.responseCode == 404) throw java.io.FileNotFoundException(url)
            if (conn.responseCode == 416) { part.delete(); throw java.io.IOException("续传位置不对，重来") }   // i18n-ignore: log / installed name
            if (mode == UpdateLogic.Resume.FAIL) throw java.io.IOException("HTTP ${conn.responseCode}")
            val append = mode == UpdateLogic.Resume.APPEND
            if (append && UpdateLogic.contentRangeStart(conn.getHeaderField("Content-Range")) != have) {
                part.delete(); throw java.io.IOException("续传位置对不上，从头来")   // i18n-ignore: log / installed name
            }
            val base = if (append) have else 0L
            val total = (conn.contentLengthLong.takeIf { it > 0 }?.plus(base)) ?: expSize ?: -1L
            var done = base
            var lastPct = -2; var lastAt = 0L
            conn.inputStream.use { ins ->
                FileOutputStream(part, append).use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = ins.read(buf); if (n < 0) break
                        out.write(buf, 0, n); done += n
                        if (UpdateLogic.tooBig(done, total)) { part.delete(); throw java.io.IOException("文件大得不正常，停止下载") }   // i18n-ignore: log / installed name
                        val pct = UpdateLogic.percent(done, total)
                        val now = System.currentTimeMillis()
                        if (pct != lastPct && now - lastAt > 700) {
                            lastPct = pct; lastAt = now
                            set(c, "downloading", pct); showProgress(c, ver, pct)
                        }
                    }
                }
            }
            if (total > 0 && part.length() != total) throw java.io.IOException("下载中断（${part.length()}/$total）")   // i18n-ignore: log / installed name
        } finally { conn.disconnect() }
    }

    /** 全部检查；通过返回 null，否则返回给用户看的原因。 */
    private fun check(c: Context, f: File, ver: String, expSha: String?, expSize: Long?): String? {
        val sha = UpdateLogic.sha256(f)
        when (UpdateLogic.integrity(f.length(), sha, expSize, expSha)) {
            UpdateLogic.Integrity.BAD_SIZE, UpdateLogic.Integrity.BAD_HASH -> return L10n.text(c, R.string.update_mismatch)
            UpdateLogic.Integrity.OK -> {}
        }
        val pm = c.packageManager
        val info = archiveInfo(pm, f) ?: return L10n.text(c, R.string.update_unreadable)
        val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
        when (UpdateLogic.identity(info.packageName, info.versionName, code, ver, installedCode(c))) {
            UpdateLogic.Identity.WRONG_PACKAGE -> return L10n.text(c, R.string.update_wrong_package)
            UpdateLogic.Identity.WRONG_VERSION -> return L10n.text(c, R.string.update_wrong_version)
            UpdateLogic.Identity.NOT_NEWER -> return L10n.text(c, R.string.update_not_newer)
            UpdateLogic.Identity.OK -> {}
        }
        val legacy = UpdateLogic.useLegacySignatures(Build.VERSION.SDK_INT)
        val flags = if (legacy) legacyFlag() else PackageManager.GET_SIGNING_CERTIFICATES
        val installed = try { pm.getPackageInfo(c.packageName, flags) } catch (e: Exception) { return L10n.text(c, R.string.update_no_own_signature) }
        val mine = signers(installed, legacy)
        val theirs = signers(info, legacy)
        val history = if (legacy) emptySet() else history(info)
        if (!UpdateLogic.signaturesMatch(mine, theirs, history)) return L10n.text(c, R.string.update_bad_signature)
        return null
    }

    private fun archiveInfo(pm: PackageManager, f: File): PackageInfo? = try {
        pm.getPackageArchiveInfo(f.path, if (UpdateLogic.useLegacySignatures(Build.VERSION.SDK_INT)) legacyFlag() else PackageManager.GET_SIGNING_CERTIFICATES)
    } catch (e: Exception) { null }

    @Suppress("DEPRECATION") private fun legacyFlag() = PackageManager.GET_SIGNATURES

    private fun certSha(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }
    @Suppress("DEPRECATION")
    private fun signers(i: PackageInfo, legacy: Boolean): Set<String> =
        if (legacy) i.signatures?.map { certSha(it.toByteArray()) }?.toSet() ?: emptySet()
        else i.signingInfo?.apkContentsSigners?.map { certSha(it.toByteArray()) }?.toSet() ?: emptySet()
    private fun history(i: PackageInfo): Set<String> =
        i.signingInfo?.takeIf { it.hasPastSigningCertificates() }?.signingCertificateHistory?.map { certSha(it.toByteArray()) }?.toSet() ?: emptySet()

    private fun ready(c: Context, ver: String) {
        set(c, "ready")
        val a = LuluApp.resumed
        if (a != null) { Engine.main.post { install(a) } }
        else notifyDone(c, L10n.text(c, R.string.update_ready_title, ver), L10n.text(c, R.string.update_ready_text), retry = false, install = true)
    }

    /** 「安装」：先再查一遍文件（下载到现在没被换过），没有「允许安装未知应用」就先去开，开了回来（MainActivity.onResume → resumeAfterSettings）接着装。 */
    fun install(a: Context) {
        val ctx = a.applicationContext
        val f = apk?.takeIf { it.isFile } ?: run { fail(ctx, L10n.text(ctx, R.string.update_gone)); return }
        val ver = version ?: UpdateCheck.latest(ctx) ?: run { fail(ctx, L10n.text(ctx, R.string.update_none)); return }
        if (!a.packageManager.canRequestPackageInstalls()) {
            set(ctx, "needPermission")
            try {
                a.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${a.packageName}"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) { fail(ctx, L10n.text(ctx, R.string.update_no_settings)) }
            return
        }
        set(ctx, "verifying")
        exec.execute {
            UpdateLogic.guarded({
                val bad = check(ctx, f, ver, UpdateCheck.expectedSha(ctx, ver), UpdateCheck.expectedSize(ctx, ver))
                if (bad != null) { f.delete(); fail(ctx, bad); return@guarded }
                Engine.main.post { launchInstaller(a, ctx, f) }
            }, { t -> Log.w(TAG, "install check", t); fail(ctx, L10n.text(ctx, R.string.update_error, t.message ?: L10n.text(ctx, R.string.unknown_reason))) })
        }
    }

    private fun launchInstaller(a: Context, ctx: Context, f: File) {
        try {
            val uri = FileProvider.getUriForFile(a, "${a.packageName}.updates", f)
            a.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
            set(ctx, "ready")
        } catch (e: Throwable) {
            Log.w(TAG, "install", e)
            fail(ctx, L10n.text(ctx, R.string.update_no_installer))
        }
    }

    /** MainActivity 回到前台：刚从「允许安装未知应用」设置页回来，允许了就接着装。 */
    fun resumeAfterSettings(a: Activity) {
        if (phase == "needPermission" && a.packageManager.canRequestPackageInstalls()) install(a)
    }

    private fun showProgress(c: Context, ver: String, pct: Int) {
        if (!Notifier.allowed(c)) return
        val b = NotificationCompat.Builder(c, LuluApp.CH_UPDATES)
            .setSmallIcon(R.drawable.ic_stat_lulu).setColor(0xFFF08A24.toInt())
            .setContentTitle(L10n.text(c, R.string.update_downloading, ver))
            .setOngoing(true).setOnlyAlertOnce(true).setSilent(true)
            .setProgress(100, pct.coerceAtLeast(0), pct < 0)
        try { NotificationManagerCompat.from(c).notify(NOTIF_ID, b.build()) } catch (e: SecurityException) { Log.w(TAG, "notify", e) }
    }

    private fun notifyDone(c: Context, title: String, text: String, retry: Boolean, install: Boolean = false) {
        if (!Notifier.allowed(c)) return
        val open = Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(if (install) EXTRA_INSTALL else EXTRA_START, true)
        val b = NotificationCompat.Builder(c, LuluApp.CH_UPDATES)
            .setSmallIcon(R.drawable.ic_stat_lulu).setColor(0xFFF08A24.toInt())
            .setContentTitle(title).setContentText(text).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, 80, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        if (retry) b.addAction(0, L10n.text(c, R.string.manual_download), PendingIntent.getActivity(c, 81,
            Intent(Intent.ACTION_VIEW, Uri.parse(UpdateCheck.DOWNLOAD_URL)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE))
        try { NotificationManagerCompat.from(c).notify(NOTIF_ID, b.build()) } catch (e: SecurityException) { Log.w(TAG, "notify", e) }
    }
}

/** 通知上的「更新」按钮：后台开始下载（不用先打开 App）。 */
class UpdateReceiver : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) { Updater.start(context) }
}
