import Foundation
import LuluCore

/// 停用旧版本 (LuluCore ClientCutoff, docs/upgrade-compat.md §47): reads the hosted relay's public `GET /notice.json` at
/// launch and every 6 h, keeps the last good answer in the profile's defaults (a launch without network still knows).
/// Only while some pair uses 噜噜中转 (`base()` is nil otherwise: pairs on a Firebase of their own never ask). A 404 (a relay
/// without the notice) clears it; a network error or junk keeps what we have. A bare GET: no ids, no cookies.
@MainActor
final class CutoffController {
    static let defaultsKey = "cutoffNotice"
    private let defaults: UserDefaults
    private let session: URLSession
    private var timer: Timer?
    private(set) var notice: CutoffNotice?
    /// The notice changed (also: set by `--fake-cutoff-notice`).
    var onChange: (() -> Void)?

    init(defaults: UserDefaults, session: URLSession = .shared) {
        self.defaults = defaults
        self.session = session
        notice = defaults.data(forKey: Self.defaultsKey).flatMap(CutoffNotice.init(json:))
    }

    /// Tests (`--fake-cutoff-notice <json>`): this notice, nothing read from the network or stored.
    private(set) var fixed = false
    func fix(_ json: String) {
        fixed = true
        notice = CutoffNotice(json: Data(json.utf8))
        onChange?()
    }

    func start(base: @escaping () -> URL?) {
        guard !fixed, timer == nil else { return }
        Task { await refresh(base: base()) }
        timer = Timer.scheduledTimer(withTimeInterval: CutoffNotice.refreshInterval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { guard let self else { return }; Task { await self.refresh(base: base()) } }
        }
    }

    /// A pair was added / its relay became known: read now.
    func refreshNow(base: URL?) { guard !fixed else { return }; Task { await refresh(base: base) } }

    private func refresh(base: URL?) async {
        guard let base, let url = URL(string: CutoffNotice.path, relativeTo: base.appendingPathComponent("")) else { return }
        var req = URLRequest(url: url, timeoutInterval: 8)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.httpShouldHandleCookies = false
        guard let (data, resp) = try? await session.data(for: req), let http = resp as? HTTPURLResponse else { return }
        if http.statusCode == 404 { set(nil) }
        else if (200..<300).contains(http.statusCode), let n = CutoffNotice(json: data) { set(n) }
    }

    private func set(_ n: CutoffNotice?) {
        guard !fixed, n != notice else { return }   // a fixed (test) notice is never replaced by an answer that was already on its way
        notice = n
        if let n { defaults.set(n.json, forKey: Self.defaultsKey) } else { defaults.removeObject(forKey: Self.defaultsKey) }
        onChange?()
    }
}
