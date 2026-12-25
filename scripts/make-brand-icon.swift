// Original FREQ. letterform from the approved header. A compact F + signal
// point is readable at launcher size; OS applies corner mask, never baked.
// No external fonts, generated artwork, screenshot, or app UI pixels.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

guard CommandLine.arguments.count >= 3,
      let size = Int(CommandLine.arguments[2]), (16...1024).contains(size) else {
    fatalError("Usage: make-brand-icon.swift OUTPUT.png SIZE [foreground]")
}
let out = URL(fileURLWithPath: CommandLine.arguments[1])
let foreground = CommandLine.arguments.count > 3 && CommandLine.arguments[3] == "foreground"
guard let context = CGContext(data:nil, width:size, height:size,
  bitsPerComponent:8, bytesPerRow:0, space:CGColorSpace(name:CGColorSpace.sRGB)!,
  bitmapInfo:(foreground ? CGImageAlphaInfo.premultipliedLast : CGImageAlphaInfo.noneSkipLast).rawValue) else { fatalError("Context") }
let scale=CGFloat(size)/1024
context.scaleBy(x:scale,y:scale)
context.translateBy(x:0,y:1024)
context.scaleBy(x:1,y:-1)
func color(_ r:CGFloat,_ g:CGFloat,_ b:CGFloat){context.setFillColor(red:r,green:g,blue:b,alpha:1)}
if !foreground {color(0.035,0.035,0.035);context.fill(CGRect(x:0,y:0,width:1024,height:1024))}
context.setShouldAntialias(true)
// Exact F polygon from header's approved vector (with all editable geometry).
let coords:[(CGFloat,CGFloat)] = [(38,5.89),(33,7.36),(27,10.73),(24,13.44),(20.62,18),(2.49,62),(2.44,63),(3,63.45),(19,63.43),(21.10,60),(27.93,43),(29,42.21),(61,42.17),(62.48,40),(64.46,35),(65.90,31),(65.68,30),(65,29.68),(35,29.66),(33.83,29),(35.76,24),(36.97,22),(39,20.08),(43,18.52),(73,18.24),(74.34,17),(78.94,6),(78,5.15),(44,5.24)]
// 64% optical width with large native/adaptive safety margin, position centered.
func place(_ p:(CGFloat,CGFloat))->CGPoint {CGPoint(x:254+(p.0-2.44)*5.7,y:344+(p.1-5.15)*5.7)}
let path=CGMutablePath();path.move(to:place(coords[0]));for p in coords.dropFirst(){path.addLine(to:place(p))};path.closeSubpath()
color(0.973,0.965,0.949);context.addPath(path);context.fillPath()
// Orange radio detent, same accent used in the product, not a separate badge.
color(1,0.529,0.039);context.fillEllipse(in:CGRect(x:691,y:609,width:76,height:76))
guard let image=context.makeImage(),let destination=CGImageDestinationCreateWithURL(out as CFURL,UTType.png.identifier as CFString,1,nil)else{fatalError("PNG destination")}
CGImageDestinationAddImage(destination,image,nil)
guard CGImageDestinationFinalize(destination)else{fatalError("PNG write")}
