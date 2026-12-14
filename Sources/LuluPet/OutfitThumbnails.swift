import AppKit
import LuluCore

/// One outfit's picture card image, shared by the 👗 造型衣橱 and the recipient picker: the build-time thumbnail
/// (Resources/OutfitThumbs), else the idle clip's first frame. Cached per "character/outfit".
@MainActor
final class OutfitThumbnails {
    private let sprites: SpriteCatalog
    private var cache: [String: NSImage] = [:]

    init(sprites: SpriteCatalog) { self.sprites = sprites }

    func image(_ character: Role, outfit: String) -> NSImage? {
        let key = "\(character.rawValue)/\(outfit)"
        if let t = cache[key] { return t }
        let img: NSImage?
        if let url = sprites.thumbnailURL(character, outfit: outfit) {
            img = NSImage(contentsOf: url)
        } else if let url = sprites.clip(character, outfit: outfit, action: .idle)?.frames.first {
            img = ClipPreview.decode(url, maxPixels: 240).map { NSImage(cgImage: $0, size: NSSize(width: $0.width, height: $0.height)) }
        } else {
            img = nil
        }
        cache[key] = img
        return img
    }
}
