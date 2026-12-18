import Foundation
import UIKit
import WidgetKit

/// Writes the page's snapshot (web/js/ui/native-snapshot.js) into the App Group for the home-screen widget, plus a
/// still of each pet in its current outfit, cut from the bundled sprites (web/assets/manifest.json: the outfit's
/// `idle` clip, first frame). The widget is reloaded only when something it shows changed.
@MainActor
final class WidgetFeed {
    static let shared = WidgetFeed()

    private var last: WidgetSnapshot?
    private var lastLooks: [String: String] = [:]   // slot → "character/outfit" already drawn
    private lazy var manifest: [String: Any]? = {
        guard let url = Bundle.main.url(forResource: "manifest", withExtension: "json", subdirectory: "web/assets"),
              let data = try? Data(contentsOf: url) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }()

    func update(_ raw: Any?) {
        guard let raw, JSONSerialization.isValidJSONObject(raw),
              let data = try? JSONSerialization.data(withJSONObject: raw),
              var snap = try? JSONDecoder().decode(WidgetSnapshot.self, from: data), snap.v == 1,
              let url = LuluShared.snapshotURL else { return }
        var same = last
        same?.at = snap.at
        if same == snap { return }   // only the time moved
        last = snap
        snap.at = snap.at > 0 ? snap.at : Date().timeIntervalSince1970 * 1000
        try? JSONEncoder().encode(snap).write(to: url, options: .atomic)
        drawPet("me", snap.me.character, snap.me.outfit)
        if let ta = snap.ta { drawPet("ta", ta.character, ta.outfit) }
        WidgetCenter.shared.reloadTimelines(ofKind: LuluShared.widgetKind)
    }

    private func drawPet(_ slot: String, _ character: String, _ outfit: String?) {
        let key = "\(character)/\(outfit ?? "")"
        guard lastLooks[slot] != key, let url = LuluShared.petImageURL(slot),
              let image = Self.still(manifest: manifest, character: character, outfit: outfit),
              let png = image.pngData() else { return }
        try? png.write(to: url, options: .atomic)
        lastLooks[slot] = key
    }

    /// First frame of the outfit's idle clip (unknown outfit → the character's default, like the page's outfitOf).
    static func still(manifest: [String: Any]?, character: String, outfit: String?) -> UIImage? {
        guard let manifest,
              let chars = manifest["characters"] as? [String: Any],
              let c = chars[character] as? [String: Any],
              let outfits = c["outfits"] as? [String: Any],
              let order = c["order"] as? [String] else { return nil }
        let name = outfit.flatMap { outfits[$0] != nil ? $0 : nil } ?? order.first
        guard let name, let o = outfits[name] as? [String: Any],
              let actions = o["actions"] as? [String: Any], let clipKey = actions["idle"] as? String,
              let clips = manifest["clips"] as? [String: Any], let clip = clips[clipKey] as? [String: Any],
              let file = clip["file"] as? String,
              let cols = clip["cols"] as? Int, let w = clip["w"] as? Int, let h = clip["h"] as? Int,
              let url = Bundle.main.resourceURL?.appendingPathComponent("web/assets").appendingPathComponent(file),
              let sheet = UIImage(contentsOfFile: url.path)?.cgImage else { return nil }
        let cell = (clip["seq"] as? [Int])?.first ?? 0
        let rect = CGRect(x: (cell % cols) * w, y: (cell / cols) * h, width: w, height: h)
        guard let frame = sheet.cropping(to: rect) else { return nil }
        return UIImage(cgImage: frame)
    }
}
