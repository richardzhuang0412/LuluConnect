package com.lulupet.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream

/** 一键更新的纯逻辑：下载地址、完整性、签名对比、包身份、断点续传、版本选择（镜像落后规则）。 */
class UpdateLogicTest {
    @Test fun urlsMirrorFirstThenGithub() {
        val u = UpdateLogic.apkUrls("0.36.0")
        assertEquals("https://app.richzlulupet.com/dl/v0.36.0/LuluPet-Android.apk", u[0])
        assertEquals("https://github.com/richardzhuang0412/LuluConnect/releases/download/v0.36.0/LuluPet-Android.apk", u[1])
        assertTrue(UpdateLogic.apkUrls("../evil").isEmpty())
        assertTrue(UpdateLogic.apkUrls("0.36").isEmpty())
        assertTrue(UpdateLogic.apkUrls("v0.36.0").isEmpty())
    }

    @Test fun sha256Known() {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", UpdateLogic.sha256(ByteArrayInputStream("abc".toByteArray())))
    }

    @Test fun normalizeSha() {
        val h = "BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD"
        assertEquals(h.lowercase(), UpdateLogic.normalizeSha(h))
        assertEquals(h.lowercase(), UpdateLogic.normalizeSha("sha256:$h"))
        assertNull(UpdateLogic.normalizeSha("abc"))
        assertNull(UpdateLogic.normalizeSha(null))
        assertNull(UpdateLogic.normalizeSha(""))
    }

    @Test fun integrity() {
        val h = "a".repeat(64)
        assertEquals(UpdateLogic.Integrity.OK, UpdateLogic.integrity(10, h, 10, h))
        assertEquals(UpdateLogic.Integrity.OK, UpdateLogic.integrity(10, h, null, null))   // 没给就只靠签名
        assertEquals(UpdateLogic.Integrity.OK, UpdateLogic.integrity(10, h, 0, "garbage"))  // 无效的期望值当作没给
        assertEquals(UpdateLogic.Integrity.BAD_SIZE, UpdateLogic.integrity(9, h, 10, h))
        assertEquals(UpdateLogic.Integrity.BAD_HASH, UpdateLogic.integrity(10, h, 10, "b".repeat(64)))
        assertEquals(UpdateLogic.Integrity.OK, UpdateLogic.integrity(10, h, 10, h.uppercase()))
    }

    @Test fun signatures() {
        val a = setOf("aa", "bb"); val b = setOf("cc")
        assertTrue(UpdateLogic.signaturesMatch(a, setOf("bb", "aa")))
        assertFalse(UpdateLogic.signaturesMatch(a, b))
        assertFalse(UpdateLogic.signaturesMatch(a, setOf("aa")))      // 少了一个签名
        assertFalse(UpdateLogic.signaturesMatch(emptySet(), emptySet()))
        assertFalse(UpdateLogic.signaturesMatch(a, emptySet()))
        assertFalse(UpdateLogic.signaturesMatch(emptySet(), a))
        // 新包换过签名，但签名历史里有现在这个：Android 自己也允许
        assertTrue(UpdateLogic.signaturesMatch(b, setOf("dd"), setOf("cc", "dd")))
        assertFalse(UpdateLogic.signaturesMatch(b, setOf("dd"), setOf("ee", "dd")))
    }

    @Test fun identity() {
        val p = UpdateLogic.PACKAGE
        assertEquals(UpdateLogic.Identity.OK, UpdateLogic.identity(p, "0.36.0", 3600, "0.36.0", 3500))
        assertEquals(UpdateLogic.Identity.WRONG_PACKAGE, UpdateLogic.identity("com.evil", "0.36.0", 3600, "0.36.0", 3500))
        assertEquals(UpdateLogic.Identity.WRONG_PACKAGE, UpdateLogic.identity(null, "0.36.0", 3600, "0.36.0", 3500))
        assertEquals(UpdateLogic.Identity.WRONG_VERSION, UpdateLogic.identity(p, "0.35.9", 3600, "0.36.0", 3500))
        assertEquals(UpdateLogic.Identity.NOT_NEWER, UpdateLogic.identity(p, "0.36.0", 3500, "0.36.0", 3500))
    }

    @Test fun resume() {
        assertNull(UpdateLogic.rangeHeader(0))
        assertEquals("bytes=1024-", UpdateLogic.rangeHeader(1024))
        assertEquals(UpdateLogic.Resume.APPEND, UpdateLogic.resumeMode(206, true))
        assertEquals(UpdateLogic.Resume.RESTART, UpdateLogic.resumeMode(200, true))   // 服务器不支持 Range：整个重来
        assertEquals(UpdateLogic.Resume.RESTART, UpdateLogic.resumeMode(200, false))
        assertEquals(UpdateLogic.Resume.FAIL, UpdateLogic.resumeMode(206, false))
        assertEquals(UpdateLogic.Resume.FAIL, UpdateLogic.resumeMode(503, true))
        assertEquals(50, UpdateLogic.percent(50, 100)); assertEquals(-1, UpdateLogic.percent(5, 0)); assertEquals(100, UpdateLogic.percent(120, 100))
    }

    /** 过期镜像规则：镜像比我现在的新才算数；否则还问 GitHub，取较高的。 */
    @Test fun staleMirrorRule() {
        assertEquals("0.36.0", UpdateCheck.pickLatest("0.36.0", { error("镜像已经够新，不该问 GitHub") }, "0.35.0"))
        assertEquals("0.36.0", UpdateCheck.pickLatest("0.35.0", { "0.36.0" }, "0.35.0"))   // 镜像落后
        assertEquals("0.36.1", UpdateCheck.pickLatest("0.36.0", { "v0.36.1" }, "0.36.0"))
        assertEquals("0.35.0", UpdateCheck.pickLatest("0.35.0", { null }, "0.35.0"))
        assertEquals("0.36.0", UpdateCheck.pickLatest(null, { "0.36.0" }, "0.35.0"))
    }

    @Test fun sdkBranchForSignatures() {
        assertTrue(UpdateLogic.useLegacySignatures(26)); assertTrue(UpdateLogic.useLegacySignatures(27))
        assertFalse(UpdateLogic.useLegacySignatures(28)); assertFalse(UpdateLogic.useLegacySignatures(36))
    }

    @Test fun phaseRecoversAfterThrownError() {
        var phase = "downloading"
        assertFalse(UpdateLogic.canStart(phase))
        UpdateLogic.guarded({ throw NoSuchMethodError("boom") }, { phase = "failed" })   // Error，不是 Exception
        assertEquals("failed", phase)
        assertTrue(UpdateLogic.canStart(phase))   // 失败后可以再点「更新」
        assertTrue(UpdateLogic.canStart("ready")); assertTrue(UpdateLogic.canStart("needPermission"))
        assertFalse(UpdateLogic.canStart("verifying"))
    }

    @Test fun contentRangeSizeAndCleanup() {
        assertEquals(1024L, UpdateLogic.contentRangeStart("bytes 1024-2047/4096"))
        assertEquals(0L, UpdateLogic.contentRangeStart("bytes 0-9/*"))
        assertNull(UpdateLogic.contentRangeStart(null)); assertNull(UpdateLogic.contentRangeStart("items 1-2/3"))
        assertFalse(UpdateLogic.tooBig(100, 100)); assertTrue(UpdateLogic.tooBig(101, 100))   // 已知大小：超了就停
        assertFalse(UpdateLogic.tooBig(UpdateLogic.MAX_UNKNOWN_BYTES, -1)); assertTrue(UpdateLogic.tooBig(UpdateLogic.MAX_UNKNOWN_BYTES + 1, -1))
        // run() 返回后：install() 刚把状态设成「检查中」不算卡住，只有还在「下载中」才算
        assertFalse(UpdateLogic.stuckAfterRun("verifying")); assertFalse(UpdateLogic.stuckAfterRun("ready")); assertTrue(UpdateLogic.stuckAfterRun("downloading"))
        assertTrue(UpdateLogic.keepName("LuluPet-Android-0.36.0.apk", "0.36.0"))
        assertTrue(UpdateLogic.keepName("LuluPet-Android-0.36.0.apk.part1", "0.36.0"))
        assertFalse(UpdateLogic.keepName("LuluPet-Android-0.36.0.apk.bak", "0.36.0"))
        assertFalse(UpdateLogic.keepName("LuluPet-Android-0.36.01.apk", "0.36.0"))
        assertFalse(UpdateLogic.keepName("LuluPet-Android-0.36.0.apk", null))
    }

    @Test fun retryBackoffAndFailureReasons() {
        // 断网：等 2 / 5 / 10 秒再试，最后一次之后不等（换下一个来源）；总共不会立刻连试
        assertEquals(listOf(2_000L, 5_000L, 10_000L, 0L), (1..UpdateLogic.ATTEMPTS_PER_SOURCE).map { UpdateLogic.retryDelayMs(it) })
        assertEquals(0L, UpdateLogic.retryDelayMs(0)); assertEquals(0L, UpdateLogic.retryDelayMs(9))
        // 给用户看哪条原因：被拒绝（哈希 / 签名）> 网络 > 镜像里没有；同级留先出现的
        val rejected = UpdateLogic.Failure(UpdateLogic.FailKind.REJECTED, "对不上")
        val net1 = UpdateLogic.Failure(UpdateLogic.FailKind.NETWORK, "镜像连不上")
        val net2 = UpdateLogic.Failure(UpdateLogic.FailKind.NETWORK, "GitHub 连不上")
        val nf = UpdateLogic.Failure(UpdateLogic.FailKind.NOT_FOUND, "404")
        assertEquals(rejected, UpdateLogic.worseFailure(UpdateLogic.worseFailure(rejected, nf), net2))   // 先被拒绝，后面 404 / 断网也盖不掉
        assertEquals(rejected, UpdateLogic.worseFailure(UpdateLogic.worseFailure(nf, net1), rejected))
        assertEquals(net1, UpdateLogic.worseFailure(net1, net2))
        assertEquals(net1, UpdateLogic.worseFailure(nf, net1))
        assertEquals(nf, UpdateLogic.worseFailure(null, nf))
    }

    @Test fun leftoverPartFile() {
        assertTrue(UpdateLogic.partComplete(100, 100)); assertFalse(UpdateLogic.partComplete(99, 100))
        assertFalse(UpdateLogic.partComplete(0, null)); assertFalse(UpdateLogic.partComplete(0, 0)); assertFalse(UpdateLogic.partComplete(100, null))
        assertTrue(UpdateLogic.partTooLarge(101, 100)); assertFalse(UpdateLogic.partTooLarge(100, 100)); assertFalse(UpdateLogic.partTooLarge(500, null))
        // 半截文件只用 .part0；旧版留下的 .part1… 也算该留的名字（清理时按版本一起管）
        assertTrue(UpdateLogic.keepName("LuluPet-Android-0.36.2.apk.part0", "0.36.2"))
    }
}
