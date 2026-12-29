package com.lulupet.android

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/**
 * 原生部分的语言（docs/i18n.md）：网页里的设置说了算（lang.js → luluDesktop.setPrefs → Bridge.setLang），不只看系统语言。
 * 文字在 res/values/（中文，默认）和 res/values-en/，一律经 [text] 取——直接 getString 会跟系统语言走，英文还没发布时
 * 系统是英文的手机就会看到英文。
 */
object L10n {
    /** 和 web/js/core/i18n.js 的 ENGLISH_RELEASED 一致（web/tests/i18n-native.test.mjs 检查）。 */
    const val ENGLISH_RELEASED = true

    /** 要用的语言："en" 只在发布了、或网页开着开发开关时。 */
    fun effective(lang: String?, dev: Boolean, released: Boolean = ENGLISH_RELEASED): String =
        if (lang == "en" && (released || dev)) "en" else "zh"

    private fun prefs(c: Context) = c.getSharedPreferences("lulu", Context.MODE_PRIVATE)
    fun dev(c: Context): Boolean = prefs(c).getBoolean("uiLangDev", false)
    fun lang(c: Context): String = effective(prefs(c).getString("uiLang", null), dev(c))

    /** 记下网页报来的语言；返回实际语言是不是变了。 */
    fun set(c: Context, lang: String, dev: Boolean): Boolean {
        val before = lang(c)
        prefs(c).edit().putString("uiLang", effective(lang, dev)).putBoolean("uiLangDev", dev).apply()
        return before != lang(c)
    }

    fun text(c: Context, id: Int, vararg args: Any): String {
        val cfg = Configuration(c.resources.configuration)
        cfg.setLocale(if (lang(c) == "en") Locale.ENGLISH else Locale.SIMPLIFIED_CHINESE)
        return c.createConfigurationContext(cfg).resources.getString(id, *args)
    }
}
