#if DEBUG
import Foundation
import WebKit

/// Debug builds only: a way for test scripts to run JavaScript in the page without tapping the simulator.
/// Write `<data container>/Documents/dev-eval.js` (`xcrun simctl get_app_container <device> com.lulupet.ios data`);
/// within a second it is run (as an async function body, `return` gives the result) and deleted, and the result (JSON)
/// or the error is written to `Documents/dev-eval.out`. The page's console.warn / error and uncaught errors go to the
/// system log as `[lulu] page: …` (ios-early.js, `info.debug`). Not compiled into release builds.
@MainActor
enum DevConsole {
    private static var timer: Timer?

    static func start(_ host: WebHost) {
        guard timer == nil, let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        let input = docs.appendingPathComponent("dev-eval.js")
        let output = docs.appendingPathComponent("dev-eval.out")
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            Task { @MainActor in
                guard let source = try? String(contentsOf: input, encoding: .utf8) else { return }
                try? FileManager.default.removeItem(at: input)
                if source.hasPrefix("//nudge ") {   // experiments for the blank-pet bug
                    let sv = host.webView.scrollView
                    switch source.dropFirst(8) {
                    case "layout": host.webView.setNeedsLayout(); host.webView.layoutIfNeeded()
                    case "offset": sv.setContentOffset(CGPoint(x: 0, y: 1), animated: false); sv.setContentOffset(.zero, animated: false)
                    case "frame": let f = host.webView.frame; host.webView.frame = f.insetBy(dx: 0, dy: 1); host.webView.frame = f
                    case "display": host.webView.setNeedsDisplay(); host.webView.layer.setNeedsDisplay(); sv.layer.setNeedsDisplay()
                    default: break
                    }
                    try? "nudged".write(to: output, atomically: true, encoding: .utf8)
                    return
                }
                if source.hasPrefix("//native") {   // the web view's own scroll state (blank-pet debugging)
                    let sv = host.webView.scrollView
                    let text = "offset=\(sv.contentOffset) adjusted=\(sv.adjustedContentInset) inset=\(sv.contentInset) size=\(sv.contentSize) frame=\(host.webView.frame)"
                    try? text.write(to: output, atomically: true, encoding: .utf8)
                    return
                }
                let wrapped = "return await (async () => { \(source) \n})().then((v) => JSON.stringify(v === undefined ? null : v));"
                host.webView.callAsyncJavaScript(wrapped, arguments: [:], in: nil, in: .page) { result in
                    let text: String
                    switch result {
                    case .success(let v): text = (v as? String) ?? "null"
                    case .failure(let e): text = "ERROR: \(e)"
                    }
                    try? text.write(to: output, atomically: true, encoding: .utf8)
                }
            }
        }
    }
}
#endif
