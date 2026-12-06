// Generates the DMG window background: dmg-background.png (660×400) and dmg-background@2x.png, an arrow from the app to
// the Applications folder and a caption. The icon centres match app/dmg/settings.py.
//   swift app/tools/make-dmg-background.swift app/Resources
import AppKit

let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let W: CGFloat = 660, H: CGFloat = 400
let iconY: CGFloat = 185                       // from the top, as Finder counts
let appX: CGFloat = 170, appsX: CGFloat = 490  // icon centres; the icons are 128 pt

func render(scale: CGFloat) -> Data {
    let cs = CGColorSpace(name: CGColorSpace.sRGB)!
    let ctx = CGContext(data: nil, width: Int(W * scale), height: Int(H * scale), bitsPerComponent: 8, bytesPerRow: 0,
                        space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.scaleBy(x: scale, y: scale)
    func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
        CGColor(colorSpace: cs, components: [CGFloat((hex >> 16) & 255) / 255, CGFloat((hex >> 8) & 255) / 255,
                                             CGFloat(hex & 255) / 255, a])!
    }
    // a quiet light background, slightly darker at the bottom
    let bg = CGGradient(colorsSpace: cs, colors: [color(0xFBFBFD), color(0xEEF0F4)] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(bg, start: CGPoint(x: 0, y: H), end: CGPoint(x: 0, y: 0), options: [])

    // the arrow: a dotted shaft and a rounded head, in the app's blue
    let y = H - iconY
    let x0 = appX + 64 + 30, x1 = appsX - 64 - 30
    ctx.setStrokeColor(color(0x3B9BFF))
    ctx.setLineCap(.round)
    ctx.setLineWidth(5)
    ctx.setLineDash(phase: 0, lengths: [0.1, 14])
    ctx.move(to: CGPoint(x: x0, y: y)); ctx.addLine(to: CGPoint(x: x1 - 8, y: y)); ctx.strokePath()
    ctx.setLineDash(phase: 0, lengths: [])
    ctx.setLineJoin(.round)
    ctx.move(to: CGPoint(x: x1 - 14, y: y + 14)); ctx.addLine(to: CGPoint(x: x1, y: y))
    ctx.addLine(to: CGPoint(x: x1 - 14, y: y - 14)); ctx.strokePath()

    // the caption, centred under the icons' labels
    let font = NSFont.systemFont(ofSize: 15, weight: .medium)
    let text = NSAttributedString(string: "Drag Real to Applications", attributes: [
        .font: font, .foregroundColor: NSColor(srgbRed: 0x55 / 255.0, green: 0x5B / 255.0, blue: 0x66 / 255.0, alpha: 1),
    ])
    let line = CTLineCreateWithAttributedString(text)
    let width = CTLineGetTypographicBounds(line, nil, nil, nil)
    ctx.textPosition = CGPoint(x: (W - CGFloat(width)) / 2, y: H - 330)
    CTLineDraw(line, ctx)

    let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
    rep.size = NSSize(width: W, height: H) // 72 dpi at 1×, 144 dpi at 2×: Finder picks the right one
    return rep.representation(using: .png, properties: [:])!
}

try! render(scale: 1).write(to: URL(fileURLWithPath: "\(out)/dmg-background.png"))
try! render(scale: 2).write(to: URL(fileURLWithPath: "\(out)/dmg-background@2x.png"))
print("wrote \(out)/dmg-background.png and @2x")
