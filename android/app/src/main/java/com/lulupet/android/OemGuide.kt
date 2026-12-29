package com.lulupet.android

/**
 * 国产 / 三星系统自己的「后台管理」：系统的电池白名单之外，它们还会按自己的规则清后台、拦开机自启。
 * 这里只有纯数据（没有 Android 类），按 Build.MANUFACTURER / Build.BRAND 认出是哪家，给出那家的设置页（按顺序试，
 * 第一个能打开的就用）和一小段步骤说明。真正去打开的是 OemSettings.kt（打不开就退到 App 详情页，永远不崩）。
 * 单元测试：app/src/test/…/OemGuideTest.kt。页面名是各家系统多年来公开的组件名，不同版本会改名，所以每家给好几个。
 */
object OemGuide {
    enum class Brand(val labelRes: Int?) {
        XIAOMI(R.string.brand_xiaomi),
        HUAWEI(R.string.brand_huawei),
        HONOR(R.string.brand_honor),
        OPPO(R.string.brand_oppo),
        VIVO(R.string.brand_vivo),
        SAMSUNG(R.string.brand_samsung),
        OTHER(null),
    }

    /** 要打开的一个系统页面：显式组件（pkg/cls），或者一个 action（可以带 package: 数据）。 */
    data class Target(
        val pkg: String? = null,
        val cls: String? = null,
        val action: String? = null,
        /** true：intent 的 data 带 package:<我们的包名>。 */
        val withPackageUri: Boolean = false,
        /** 小米省电策略页要的 extras：package_name / package_label。 */
        val miuiExtras: Boolean = false,
    )

    fun detect(manufacturer: String?, brand: String?): Brand {
        val s = "${manufacturer.orEmpty()} ${brand.orEmpty()}".lowercase()
        return when {
            listOf("xiaomi", "redmi", "poco").any { it in s } -> Brand.XIAOMI
            "honor" in s -> Brand.HONOR             // 荣耀早年 MANUFACTURER 也写 HUAWEI，BRAND 是 HONOR：先认荣耀
            "huawei" in s -> Brand.HUAWEI
            listOf("oppo", "oneplus", "realme").any { it in s } -> Brand.OPPO
            listOf("vivo", "iqoo").any { it in s } -> Brand.VIVO
            "samsung" in s -> Brand.SAMSUNG
            else -> Brand.OTHER
        }
    }

    /** 那家的「自启动 / 后台」设置页，按顺序试。OTHER 是空的（直接用系统的电池白名单 + App 详情页）。 */
    fun targets(b: Brand): List<Target> = when (b) {
        Brand.XIAOMI -> listOf(
            Target("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
            Target("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity", miuiExtras = true),
            Target("com.miui.securitycenter", "com.miui.powercenter.PowerSettings"),
        )
        Brand.HUAWEI -> listOf(
            Target("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
            Target("com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity"),
            Target("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
        )
        Brand.HONOR -> listOf(
            Target("com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
            Target("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
            Target("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
        )
        Brand.OPPO -> listOf(
            Target("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
            Target("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
            Target("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
            Target("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"),
            Target("com.coloros.oppoguardelf", "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity"),
        )
        Brand.VIVO -> listOf(
            Target("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
            Target("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
            Target("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"),
            Target("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
        )
        Brand.SAMSUNG -> listOf(
            Target("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
            Target("com.samsung.android.sm", "com.samsung.android.sm.ui.battery.BatteryActivity"),
        )
        Brand.OTHER -> emptyList()
    }

    /** 最后的退路：系统的「应用信息」页（每台手机都有）。 */
    val APP_DETAILS = Target(action = "android.settings.APPLICATION_DETAILS_SETTINGS", withPackageUri = true)

    /** 按顺序要试的全部页面：那家的页面，最后是 App 详情页。 */
    fun plan(b: Brand): List<Target> = targets(b) + APP_DETAILS

    /**
     * 按 plan 的顺序一个个试着打开（tryOpen 打开成功返回 true，打不开 / 抛异常返回 false），返回打开的那个；
     * 全都打不开返回 null。tryOpen 抛出的异常也当作打不开。
     */
    fun openFirst(b: Brand, tryOpen: (Target) -> Boolean): Target? =
        plan(b).firstOrNull { t -> try { tryOpen(t) } catch (_: Exception) { false } }

    /** 那家手机上要做的几步（文字在 res/values 和 values-en 的 strings.xml；App 里、android/README.md、网页帮助页写的是同一套）。OTHER = null。 */
    fun steps(b: Brand): Int? = when (b) {
        Brand.XIAOMI -> R.string.oem_steps_xiaomi
        Brand.HUAWEI -> R.string.oem_steps_huawei
        Brand.HONOR -> R.string.oem_steps_honor
        Brand.OPPO -> R.string.oem_steps_oppo
        Brand.VIVO -> R.string.oem_steps_vivo
        Brand.SAMSUNG -> R.string.oem_steps_samsung
        Brand.OTHER -> null
    }
}
