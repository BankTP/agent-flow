// Draws the app icon: three boxes joined by lines, one handing work to two. Writes an .iconset folder.
import AppKit

let folder = CommandLine.arguments[1]
func color(_ hex: Int) -> NSColor { NSColor(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1) }
for (points, scale) in [16, 32, 128, 256, 512].flatMap({ p in [(p, 1), (p, 2)] }) {
    let px = points * scale
    let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)
    let size = NSAffineTransform()
    size.scale(by: CGFloat(px) / 1024)
    size.concat()
    func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat, _ hex: Int) {
        color(hex).setFill()
        NSBezierPath(roundedRect: NSRect(x: x, y: y, width: w, height: h), xRadius: r, yRadius: r).fill()
    }
    box(100, 100, 824, 824, 185, 0x111111)
    let line = NSBezierPath()
    for x: CGFloat in [342, 682] {
        line.move(to: NSPoint(x: 512, y: 640))
        line.curve(to: NSPoint(x: x, y: 400), controlPoint1: NSPoint(x: 512, y: 500), controlPoint2: NSPoint(x: x, y: 540))
    }
    line.lineWidth = 36
    color(0xffffff).setStroke()
    line.stroke()
    box(392, 610, 240, 170, 44, 0xffb300)
    box(222, 250, 240, 170, 44, 0xc2410c)
    box(562, 250, 240, 170, 44, 0x0a5cff)
    NSGraphicsContext.restoreGraphicsState()
    try! image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(folder)/icon_\(points)x\(points)\(scale == 2 ? "@2x" : "").png"))
}
