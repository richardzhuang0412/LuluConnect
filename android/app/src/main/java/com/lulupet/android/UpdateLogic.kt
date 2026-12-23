package com.lulupet.android

import java.io.File
import java.io.InputStream
import java.security.MessageDigest

/**
 * 一键更新里不碰 Android 的那部分（纯 JVM，UpdateLogicTest 测它）：下载地址、完整性（大小 + sha256）、
 * 签名对不对得上、新装包是不是真的「我们的、更新的」。真正读签名 / 装包的在 Updater.kt。
 */
object UpdateLogic {
    const val PACKAGE = "com.lulupet.android"
    private const val REPO = "richardzhuang0412/LuluConnect"
    const val ASSET = "LuluPet-Android.apk"
    const val MIRROR_BASE = "https://app.richzlulupet.com/dl"

    /** 下载地址，先国内镜像、再 GitHub（镜像里没有 / 连不上就换下一个）。版本号只收 x.y.z，别的一律不拼地址。 */
    fun apkUrls(version: String): List<String> {
        if (UpdateCheck.parse(version) == null || version.startsWith("v")) return emptyList()
        return listOf("$MIRROR_BASE/v$version/$ASSET", "https://github.com/$REPO/releases/download/v$version/$ASSET")
    }

    /** 只认 64 位十六进制（大小写都行），统一成小写；别的一律当作「没给」。 */
    fun normalizeSha(s: String?): String? = s?.trim()?.removePrefix("sha256:")?.lowercase()?.takeIf { Regex("^[0-9a-f]{64}$").matches(it) }

    fun sha256(stream: InputStream): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(64 * 1024)
        while (true) { val n = stream.read(buf); if (n < 0) break; md.update(buf, 0, n) }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun sha256(f: File): String = f.inputStream().use { sha256(it) }

    enum class Integrity { OK, BAD_SIZE, BAD_HASH }

    /** 下完的文件对不对：给了大小就要一样大，给了 sha256 就要一样（没给的那项不查，签名检查还会再把关）。 */
    fun integrity(actualSize: Long, actualSha: String, expectedSize: Long?, expectedSha: String?): Integrity {
        if (expectedSize != null && expectedSize > 0 && actualSize != expectedSize) return Integrity.BAD_SIZE
        val want = normalizeSha(expectedSha)
        if (want != null && !want.equals(actualSha, ignoreCase = true)) return Integrity.BAD_HASH
        return Integrity.OK
    }

    /**
     * 新装包的签名要和手机上现在这个 App 的一样（都是证书的 sha256）：
     * 完全一样；或者新包的「签名历史」里有现在这个（换过签名但按 Android 的规则能升级）。空的一律不算。
     */
    fun signaturesMatch(installed: Set<String>, apkCurrent: Set<String>, apkHistory: Set<String> = emptySet()): Boolean {
        if (installed.isEmpty() || apkCurrent.isEmpty()) return false
        if (installed == apkCurrent) return true
        return apkHistory.containsAll(installed)
    }

    enum class Identity { OK, WRONG_PACKAGE, WRONG_VERSION, NOT_NEWER }

    /** 包名是我们的、版本号就是要的那个、而且比手机上的新（不装旧包、不装别的 App）。 */
    fun identity(pkg: String?, versionName: String?, versionCode: Long, wantVersion: String, installedCode: Long): Identity = when {
        pkg != PACKAGE -> Identity.WRONG_PACKAGE
        versionName != wantVersion -> Identity.WRONG_VERSION
        versionCode <= installedCode -> Identity.NOT_NEWER
        else -> Identity.OK
    }

    /** 断点续传：已有 have 字节就从那里接着要。 */
    fun rangeHeader(have: Long): String? = if (have > 0) "bytes=$have-" else null

    /** 服务器对 Range 的答复：206 接着写；200 是整个文件重来；其他不行。 */
    enum class Resume { APPEND, RESTART, FAIL }
    fun resumeMode(code: Int, asked: Boolean): Resume = when {
        code == 206 && asked -> Resume.APPEND
        code == 200 -> Resume.RESTART
        else -> Resume.FAIL
    }

    /** 下载页上给人看的进度，0..100；不知道总大小时 -1。 */
    fun percent(done: Long, total: Long): Int = if (total <= 0) -1 else (done * 100 / total).toInt().coerceIn(0, 100)

    /** Android 9（API 28）起才有 GET_SIGNING_CERTIFICATES / signingInfo；更老的（minSdk 是 26）用 GET_SIGNATURES / signatures（只比完全一样，没有签名历史）。 */
    fun useLegacySignatures(sdk: Int): Boolean = sdk < 28

    /** 大小和 Content-Length 都不知道时的下载上限（安装包 ~75 MB；防止被喂无限大的东西）。 */
    const val MAX_UNKNOWN_BYTES = 300L * 1024 * 1024
    /** 已下的字节超过应有的大小（已知总大小）就停；总大小不知道时以 300 MB 为限。 */
    fun tooBig(done: Long, total: Long): Boolean = done > (if (total > 0) total else MAX_UNKNOWN_BYTES)

    /** run() 正常返回后，只有还卡在「下载中」才算停住了（「检查中」可能是接着要装的 install() 刚设的，不是卡住）。 */
    fun stuckAfterRun(phase: String): Boolean = phase == "downloading"

    /** 206 的 Content-Range（"bytes 1024-2047/4096"）起点；没有 / 看不懂 → null。 */
    fun contentRangeStart(h: String?): Long? =
        h?.let { Regex("^bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)$").find(it.trim())?.groupValues?.get(1)?.toLongOrNull() }

    /** 下载目录里该留的文件名（精确匹配：这个版本的 APK 和它的 .part0…9），其余清掉。 */
    fun keepName(name: String, latest: String?): Boolean {
        if (latest == null) return false
        return name == "LuluPet-Android-$latest.apk" || Regex("^" + Regex.escape("LuluPet-Android-$latest.apk") + "\\.part\\d$").matches(name)
    }

    /** 每个下载地址最多试几次；两次之间等一会儿（网络刚断、基站切换这种几秒内就恢复的，立刻重试 20 毫秒是白试）。 */
    const val ATTEMPTS_PER_SOURCE = 4
    /** 第 [failedAttempt]（从 1 数）次失败以后等多久再试：2 秒、5 秒、10 秒；最后一次失败后不用等（换下一个来源）。 */
    fun retryDelayMs(failedAttempt: Int): Long = when (failedAttempt) { 1 -> 2_000L; 2 -> 5_000L; 3 -> 10_000L; else -> 0L }

    /** 一个来源失败的原因，按「说哪个给用户看」排序：安装包被拒绝（哈希 / 签名不对）> 网络问题 > 镜像里没有这个版本。 */
    enum class FailKind { NOT_FOUND, NETWORK, REJECTED }
    data class Failure(val kind: FailKind, val message: String)
    /** 多个来源都失败时留哪条：级别高的；同级留先出现的（主来源的原因，不被后面的来源盖掉）。 */
    fun worseFailure(old: Failure?, new: Failure): Failure = if (old == null || new.kind.ordinal > old.kind.ordinal) new else old

    /** 上次留下的半截文件已经是完整大小了（下完、还没来得及检查就被打断）：不用再下，直接检查。 */
    fun partComplete(partSize: Long, expectedSize: Long?): Boolean = expectedSize != null && expectedSize > 0 && partSize == expectedSize
    /** 半截文件比应有的大小还大：肯定是坏的，删掉重来。 */
    fun partTooLarge(partSize: Long, expectedSize: Long?): Boolean = expectedSize != null && expectedSize > 0 && partSize > expectedSize

    /** 能不能（重新）开始：只有正在下载 / 检查时不行；失败、中断、装完都可以再来。 */
    fun canStart(phase: String): Boolean = phase != "downloading" && phase != "verifying"

    /** 跑 block；连 Error（OOM、NoSuchMethodError 等）也接住，交给 onError，调用方的状态不会卡在「下载中」。 */
    inline fun guarded(block: () -> Unit, onError: (Throwable) -> Unit) {
        try { block() } catch (t: Throwable) { onError(t) }
    }
}
