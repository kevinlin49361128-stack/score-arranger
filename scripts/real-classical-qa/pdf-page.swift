// Native PDFKit only; extract an unchanged page to an isolated fixture.
import PDFKit
import AppKit
import Foundation
let input = CommandLine.arguments[1]
let number = Int(CommandLine.arguments[2])!
let output = CommandLine.arguments[3]
let document = PDFDocument(url: URL(fileURLWithPath: input))!
let page = document.page(at: number - 1)!
let result = PDFDocument()
result.insert(page, at: 0)
guard result.write(to: URL(fileURLWithPath: output)) else { fatalError("PDF write failed") }
let image = page.thumbnail(of: NSSize(width: 1600, height: 2200), for: .mediaBox)
let representation = NSBitmapImageRep(data: image.tiffRepresentation!)!
try representation.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: output + ".png"))
print("extracted source page \(number) of \(document.pageCount)")
