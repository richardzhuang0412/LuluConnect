import SwiftUI
import UIKit
import UserNotifications
import WebKit
import WidgetKit

/// The one web page of the app (web/index.html at lulupet://app) and its bridge `window.luluDesktop`
/// (ios/renderer/ios-early.js wraps the `lulu` message handler below into the same interface Windows' preload.js has).
@MainActor
final class WebHost: NSObject {
    static let shared = WebHost()

    let viewController = UIViewController()
    private(set) var webView: WKWebView!
    private var pageReady = false
    /// Notification taps / buttons that came before the page could hear them.
    private var pendingNotificationEvents: [[String: String]] = []
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

    private override init() {
        super.init()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(AssetSchemeHandler(), forURLScheme: AssetSchemeHandler.scheme)
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let content = WKUserContentController()
        content.addScriptMessageHandler(self, contentWorld: .page, name: "lulu")
        config.userContentController = content
        webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0xfb / 255, green: 0xee / 255, blue: 0xe0 / 255, alpha: 1)
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.allowsLinkPreview = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        #if DEBUG
        webView.isInspectable = true   // Safari → 开发 → Simulator → 噜噜
        #endif
        viewController.view = webView
        // The soft keyboard going away while a page is (re)loading — the first-run pairing form reloads right after its
        // 开始 button, with the keyboard still up — leaves WebKit's visible-rect bookkeeping stale: every composited layer
        // of the new page (the pet, the 🍊 button, the ground) stays unpainted, DOM and canvas intact, until the scroll
        // view is moved once. Measured on the simulator 5 of 5 times; ios/README.md「空白的宠物」.
        NotificationCenter.default.addObserver(forName: UIResponder.keyboardDidHideNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.refreshCompositing() }
        }
        load()
        #if DEBUG
        DevConsole.start(self)
        #endif
    }

    /// Moves the scroll view by a point and back in one run-loop turn (never drawn): WebKit re-sends the visible rect and
    /// commits the layers it had left unpainted. A no-op for a healthy page (no scroll range, bounces off).
    func refreshCompositing() {
        let scroll = webView.scrollView
        Self.debugLog("refreshCompositing")
        scroll.setContentOffset(CGPoint(x: 0, y: 1), animated: false)
        DispatchQueue.main.async { scroll.setContentOffset(.zero, animated: false) }
    }

    private func load() {
        // the last permission we saw (the page gets the current one right after: refreshPermission)
        let permission = UserDefaults.standard.string(forKey: "notificationPermission") ?? "default"
        let info: [String: Any] = [
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "notificationPermission": permission,
            "devRelay": Self.devRelay ?? "",
            "idiom": UIDevice.current.userInterfaceIdiom == .pad ? "pad" : "phone",
            "debug": Self.isDebug,
            "lang": LuluL10n.lang,   // ios-early.js getPrefsSync
            "devI18n": LuluL10n.dev,
        ]
        let infoJSON = String(data: (try? JSONSerialization.data(withJSONObject: info)) ?? Data("{}".utf8), encoding: .utf8) ?? "{}"
        let early = Bundle.main.url(forResource: "ios-early", withExtension: "js", subdirectory: "web/ios").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
        let source = "window.__luluIOSInfo = \(infoJSON);\n" + early
        webView.configuration.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView.load(URLRequest(url: AssetSchemeHandler.url("index.html")))
        refreshPermission()
        Self.debugLog("loading \(AssetSchemeHandler.url("index.html")) (early script \(early.count) chars)")
    }

    /// Debug builds only: a local test relay (`xcrun simctl launch … -devRelay http://127.0.0.1:<port>`), handed to
    /// the page as `lulupet.devRelayURL` (web/js/core/hosted.js accepts only 127.0.0.1 / localhost or https there).
    #if DEBUG
    static let isDebug = true
    #else
    static let isDebug = false
    #endif

    nonisolated static func debugLog(_ line: @autoclosure () -> String) {
        #if DEBUG
        NSLog("[lulu] %@", line())
        #endif
    }

    private static var devRelay: String? {
        #if DEBUG
        return UserDefaults.standard.string(forKey: "devRelay")
        #else
        return nil
        #endif
    }

    // MARK: app life

    func phaseChanged(_ phase: ScenePhase) {
        switch phase {
        case .active:
            endBackgroundTask()
            refreshPermission()
            js("window.__luluIOS && window.__luluIOS.active()")   // widget buttons pressed meanwhile go out now
        case .background:
            // A few more seconds for the page: a message arriving right now still becomes a notification. After that
            // iOS suspends the app (no push from the relay yet: ios/README.md「通知」).
            if backgroundTask == .invalid {
                backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "lulu-linger") { [weak self] in
                    Task { @MainActor in self?.endBackgroundTask() }
                }
            }
        default:
            break
        }
    }

    private func refreshPermission() {
        Notifier.shared.permission { p in
            UserDefaults.standard.set(p, forKey: "notificationPermission")
            self.js("window.__luluIOS && window.__luluIOS.permission(\(Self.jsString(p)))")
        }
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
    }

    // MARK: to the page

    /// A tap / button / swipe-away on one of our notifications ({action, route}); kept until the page is ready.
    func deliverNotificationEvent(_ event: [String: String]) {
        guard pageReady else { pendingNotificationEvents.append(event); return }
        let json = String(data: (try? JSONSerialization.data(withJSONObject: event)) ?? Data("{}".utf8), encoding: .utf8) ?? "{}"
        js("window.__luluIOS && window.__luluIOS.notification(\(json))")
    }

    func js(_ source: String) {
        webView.evaluateJavaScript(source) { _, error in
            #if DEBUG
            if let error { NSLog("[lulu] js: \(error.localizedDescription)") }
            #endif
        }
    }

    static func jsString(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [s])) ?? Data("[\"\"]".utf8)
        let arr = String(data: data, encoding: .utf8) ?? "[\"\"]"
        return String(arr.dropFirst().dropLast())
    }

    // MARK: help (bundled web/help.html or web/en/help.html in a sheet, instead of the public page in Safari)

    private static func isHelp(_ url: URL) -> Bool { url.path.hasPrefix("/help") || url.path.hasPrefix("/en/help") }

    private func openHelp(_ link: URL) {
        let page = link.path.hasPrefix("/en/") ? "en/help.html" : "help.html"
        let hash = link.fragment.map { "#\($0)" } ?? ""
        let controller = UIViewController()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(AssetSchemeHandler(), forURLScheme: AssetSchemeHandler.scheme)
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        controller.view = view
        let url = URL(string: "\(AssetSchemeHandler.origin)/\(page)\(hash)")!
        view.load(URLRequest(url: url))
        controller.title = LuluL10n.text("help")
        controller.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak controller] _ in
            controller?.dismiss(animated: true)
        })
        let nav = UINavigationController(rootViewController: controller)
        topController().present(nav, animated: true)
    }

    private func topController() -> UIViewController {
        var top: UIViewController = viewController
        while let next = top.presentedViewController { top = next }
        return top
    }

    func openExternal(_ raw: String) {
        guard let url = URL(string: raw), let scheme = url.scheme?.lowercased() else { return }
        if url.host == "app.richzlulupet.com", Self.isHelp(url) {
            openHelp(url)
            return
        }
        guard scheme == "https" || scheme == "http" || scheme == "mailto" else { return }
        UIApplication.shared.open(url)
    }
}

// MARK: - bridge

extension WebHost: WKScriptMessageHandlerWithReply {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == AssetSchemeHandler.scheme,
              let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            replyHandler(nil, "bad message")
            return
        }
        switch cmd {
        case "ready":
            pageReady = true
            let pending = pendingNotificationEvents
            pendingNotificationEvents = []
            for e in pending { deliverNotificationEvent(e) }
            replyHandler(true, nil)
        case "notify":
            Notifier.shared.post(body["note"] as? [String: Any] ?? [:])
            replyHandler(true, nil)
        case "closeNotification":
            Notifier.shared.close(tag: body["tag"] as? String ?? "")
            replyHandler(true, nil)
        case "notificationPermission":
            Notifier.shared.permission { replyHandler($0, nil) }
        case "requestNotificationPermission":
            Notifier.shared.request { replyHandler($0, nil) }
        case "openExternal":
            openExternal(body["url"] as? String ?? "")
            replyHandler(true, nil)
        case "copyText":
            UIPasteboard.general.string = body["text"] as? String ?? ""
            replyHandler(true, nil)
        case "widgetSnapshot":
            WidgetFeed.shared.update(body["snapshot"])
            replyHandler(true, nil)
        case "setLang":
            if LuluL10n.set(body["lang"] as? String ?? "zh", dev: body["devI18n"] as? Bool ?? false) {
                WidgetCenter.shared.reloadAllTimelines()
            }
            replyHandler(true, nil)
        case "takeActions":
            replyHandler(ActionQueue.takeAll().map(\.kind), nil)
        case "log":
            #if DEBUG
            NSLog("[lulu] page: \(body["line"] as? String ?? "")")
            #endif
            replyHandler(true, nil)
        default:
            replyHandler(nil, "unknown command")
        }
    }
}

// MARK: - navigation: only our own pages load in the web view; links go to Safari

extension WebHost: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if url.scheme == AssetSchemeHandler.scheme || url.scheme == "about" { return .allow }
        openExternal(url.absoluteString)
        return .cancel
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // a reload can finish while the keyboard is still leaving (see init): once more shortly after, and the
        // keyboardDidHide observer covers the rest
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in self?.refreshCompositing() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        Self.debugLog("load failed: \(error)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        Self.debugLog("navigation failed: \(error)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageReady = false
        webView.reload()
    }

    /// window.open(…): our own help page → the help sheet; anything else → Safari. Never a second web view.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if url.scheme == AssetSchemeHandler.scheme, Self.isHelp(url) {
                openHelp(url)
            } else {
                openExternal(url.absoluteString)
            }
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: LuluL10n.text("ok"), style: .default) { _ in done.resume() })
            topController().present(alert, animated: true)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: LuluL10n.text("cancel"), style: .cancel) { _ in done.resume(returning: false) })
            alert.addAction(UIAlertAction(title: LuluL10n.text("ok"), style: .default) { _ in done.resume(returning: true) })
            topController().present(alert, animated: true)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo) async -> String? {
        await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
            alert.addTextField { $0.text = defaultText }
            alert.addAction(UIAlertAction(title: LuluL10n.text("cancel"), style: .cancel) { _ in done.resume(returning: nil) })
            alert.addAction(UIAlertAction(title: LuluL10n.text("ok"), style: .default) { [weak alert] _ in done.resume(returning: alert?.textFields?.first?.text ?? "") })
            topController().present(alert, animated: true)
        }
    }
}
