import SwiftUI
import UIKit
import UserNotifications

/// 噜噜桌宠 for iPhone / iPad: the web app (the repo's web/, bundled) in a WKWebView, plus what only an app can do —
/// system notifications through the bridge, a home-screen widget (LuluWidget) fed from the page. ios/README.md.
@main
struct LuluPetApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            WebScreen()
                .ignoresSafeArea()   // the page pads itself with env(safe-area-inset-*) (ios/renderer/ios.css)
                .background(Color(red: 0xfb / 255, green: 0xee / 255, blue: 0xe0 / 255))
        }
        .onChange(of: phase) { _, now in
            WebHost.shared.phaseChanged(now)
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // before the first notification can be answered (a tap on one may be what launched us)
        UNUserNotificationCenter.current().delegate = Notifier.shared
        return true
    }
}

private struct WebScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> UIViewController { WebHost.shared.viewController }
    func updateUIViewController(_ controller: UIViewController, context: Context) {}
}
