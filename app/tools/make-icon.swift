// Generates the Real app icon: AppIcon.png (1024, macOS grid) and icon.svg (vector, for the web), same design.
import AppKit
import CoreText

let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let S: CGFloat = 1024
let body: CGFloat = 824, inset: CGFloat = (1024 - 824) / 2

// Superellipse (squircle) points, n = 5, Apple-like continuous corners.
func squircle(_ cx: CGFloat, _ cy: CGFloat, _ r: CGFloat, n: CGFloat = 5, steps: Int = 256) -> [CGPoint] {
    (0..<steps).map { i in
        let t = CGFloat(i) / CGFloat(steps) * 2 * .pi
        let c = cos(t), s = sin(t)
        let x = pow(abs(c), 2 / n) * r * (c < 0 ? -1 : 1)
        let y = pow(abs(s), 2 / n) * r * (s < 0 ? -1 : 1)
        return CGPoint(x: cx + x, y: cy + y)
    }
}

// The R glyph, SF Pro Rounded Heavy.
let base = NSFont.systemFont(ofSize: 100, weight: .heavy)
let roundedDesc = base.fontDescriptor.withDesign(.rounded) ?? base.fontDescriptor
let font = NSFont(descriptor: roundedDesc, size: 100)! as CTFont
var ch: [UniChar] = Array("R".utf16); var glyph = CGGlyph()
CTFontGetGlyphsForCharacters(font, &ch, &glyph, 1)
let raw = CTFontCreatePathForGlyph(font, glyph, nil)!
let rb = raw.boundingBoxOfPath
// Scale: cap height ~ 47% of the canvas; the R and the dot are centered together.
let capH: CGFloat = 470
let k = capH / rb.height
let dotR: CGFloat = 46, gap: CGFloat = 26
let groupW = rb.width * k + gap + dotR * 2
let ox = (S - groupW) / 2 - rb.minX * k + 6
let oy = (S - capH) / 2 - rb.minY * k - 6
var tf = CGAffineTransform(translationX: ox, y: oy).scaledBy(x: k, y: k)
let rPath = raw.copy(using: &tf)!
let rBox = rPath.boundingBoxOfPath
let dot = CGPoint(x: rBox.maxX + gap + dotR, y: rBox.minY + dotR)

// ---------- PNG ----------
let cs = CGColorSpace(name: CGColorSpace.displayP3)!
let ctx = CGContext(data: nil, width: Int(S), height: Int(S), bitsPerComponent: 8, bytesPerRow: 0, space: cs,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: cs, components: [CGFloat((hex >> 16) & 255) / 255, CGFloat((hex >> 8) & 255) / 255, CGFloat(hex & 255) / 255, a])!
}
let sq = CGMutablePath(); sq.addLines(between: squircle(512, 512, body / 2)); sq.closeSubpath()
// drop shadow
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -12), blur: 28, color: color(0x000000, 0.35))
ctx.addPath(sq); ctx.setFillColor(color(0x15171C)); ctx.fillPath()
ctx.restoreGState()
// background gradient
ctx.saveGState(); ctx.addPath(sq); ctx.clip()
let bg = CGGradient(colorsSpace: cs, colors: [color(0x23262E), color(0x101216)] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(bg, start: CGPoint(x: 512, y: 924), end: CGPoint(x: 512, y: 100), options: [])
// soft blue glow behind the dot
let glow = CGGradient(colorsSpace: cs, colors: [color(0x3794FF, 0.28), color(0x3794FF, 0)] as CFArray, locations: [0, 1])!
ctx.drawRadialGradient(glow, startCenter: dot, startRadius: 0, endCenter: dot, endRadius: 260, options: [])
ctx.restoreGState()
// inner hairline
ctx.saveGState(); ctx.addPath(sq); ctx.setStrokeColor(color(0xFFFFFF, 0.09)); ctx.setLineWidth(3); ctx.strokePath(); ctx.restoreGState()
// R with a subtle vertical gradient and a soft shadow
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -6), blur: 16, color: color(0x000000, 0.45))
ctx.addPath(rPath); ctx.setFillColor(color(0xF4F6FA)); ctx.fillPath()
ctx.restoreGState()
ctx.saveGState(); ctx.addPath(rPath); ctx.clip()
let rg = CGGradient(colorsSpace: cs, colors: [color(0xFFFFFF), color(0xD5DBE6)] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(rg, start: CGPoint(x: 0, y: rBox.maxY), end: CGPoint(x: 0, y: rBox.minY), options: [])
ctx.restoreGState()
// dot
ctx.saveGState()
ctx.setShadow(offset: .zero, blur: 30, color: color(0x3794FF, 0.8))
ctx.addEllipse(in: CGRect(x: dot.x - dotR, y: dot.y - dotR, width: dotR * 2, height: dotR * 2)); ctx.setFillColor(color(0x3B9BFF)); ctx.fillPath()
ctx.restoreGState()
let img = ctx.makeImage()!
let rep = NSBitmapImageRep(cgImage: img)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(out)/AppIcon.png"))

// ---------- SVG (64×64 viewBox, y flipped) ----------
func svgPath(_ p: CGPath, scale: CGFloat) -> String {
    var d = ""
    func f(_ v: CGFloat) -> String { String(format: "%.2f", v) }
    func P(_ pt: CGPoint) -> String { "\(f(pt.x * scale)) \(f((S - pt.y) * scale))" }
    p.applyWithBlock { e in
        let el = e.pointee
        switch el.type {
        case .moveToPoint: d += "M\(P(el.points[0]))"
        case .addLineToPoint: d += "L\(P(el.points[0]))"
        case .addQuadCurveToPoint: d += "Q\(P(el.points[0])) \(P(el.points[1]))"
        case .addCurveToPoint: d += "C\(P(el.points[0])) \(P(el.points[1])) \(P(el.points[2]))"
        case .closeSubpath: d += "Z"
        @unknown default: break
        }
    }
    return d
}
// The web icon fills its box (browsers add no padding): use the squircle at full size.
let sc: CGFloat = 64 / body
var shift = CGAffineTransform(translationX: -inset, y: -inset)
let sqFull = sq.copy(using: &shift)!, rFull = rPath.copy(using: &shift)!
let S2 = body
func svgPathFull(_ p: CGPath) -> String {
    var d = ""
    func f(_ v: CGFloat) -> String { String(format: "%.2f", v) }
    func P(_ pt: CGPoint) -> String { "\(f(pt.x * sc)) \(f((S2 - pt.y) * sc))" }
    p.applyWithBlock { e in
        let el = e.pointee
        switch el.type {
        case .moveToPoint: d += "M\(P(el.points[0]))"
        case .addLineToPoint: d += "L\(P(el.points[0]))"
        case .addQuadCurveToPoint: d += "Q\(P(el.points[0])) \(P(el.points[1]))"
        case .addCurveToPoint: d += "C\(P(el.points[0])) \(P(el.points[1])) \(P(el.points[2]))"
        case .closeSubpath: d += "Z"
        @unknown default: break
        }
    }
    return d
}
let dx = (dot.x - inset) * sc, dy = (S2 - (dot.y - inset)) * sc, dr = dotR * sc
let svg = """
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>\
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#23262E"/><stop offset="1" stop-color="#101216"/></linearGradient>\
<linearGradient id="r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#D5DBE6"/></linearGradient>\
<radialGradient id="g" cx="\(String(format: "%.2f", dx))" cy="\(String(format: "%.2f", dy))" r="20" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#3794FF" stop-opacity=".28"/><stop offset="1" stop-color="#3794FF" stop-opacity="0"/></radialGradient>\
</defs><path d="\(svgPathFull(sqFull))" fill="url(#bg)"/><path d="\(svgPathFull(sqFull))" fill="url(#g)"/>\
<path d="\(svgPathFull(rFull))" fill="url(#r)"/><circle cx="\(String(format: "%.2f", dx))" cy="\(String(format: "%.2f", dy))" r="\(String(format: "%.2f", dr))" fill="#3B9BFF"/></svg>
"""
try! svg.write(toFile: "\(out)/icon.svg", atomically: true, encoding: .utf8)
print("ok", rBox, dot)
