#!/usr/bin/env swift
import Foundation
import PDFKit
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count >= 2 else {
    fputs("Usage: ocr_pdf_vision.swift <pdf_path> [max_pages]\n", stderr)
    exit(1)
}

let pdfPath = args[1]
let maxPages = args.count >= 3 ? Int(args[2]) : nil

guard let pdfDoc = PDFDocument(url: URL(fileURLWithPath: pdfPath)) else {
    fputs("Cannot open PDF: \(pdfPath)\n", stderr)
    exit(1)
}

let totalPages = maxPages.map { min($0, pdfDoc.pageCount) } ?? pdfDoc.pageCount
fputs("OCR macOS Vision: \(totalPages) trang (\(URL(fileURLWithPath: pdfPath).lastPathComponent))...\n", stderr)

for i in 0..<totalPages {
    guard let page = pdfDoc.page(at: i) else { continue }
    let pageRect = page.bounds(for: .mediaBox)
    let scale: CGFloat = 2.0
    let width = Int(pageRect.width * scale)
    let height = Int(pageRect.height * scale)
    guard width > 0 && height > 0 else { continue }

    guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
          let ctx = CGContext(
              data: nil,
              width: width,
              height: height,
              bitsPerComponent: 8,
              bytesPerRow: 0,
              space: colorSpace,
              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
          ) else { continue }

    ctx.setFillColor(CGColor.white)
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
    ctx.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: ctx)

    guard let cgImage = ctx.makeImage() else { continue }

    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["vi-VT", "en-US"]
    request.usesLanguageCorrection = true

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    do {
        try handler.perform([request])
    } catch {
        fputs("Vision OCR error on page \(i + 1): \(error)\n", stderr)
        exit(2)
    }

    if let observations = request.results {
        // Sort top-to-bottom (Vision Y is bottom-up, so descending Y)
        let sorted = observations.sorted { $0.boundingBox.midY > $1.boundingBox.midY }
        for obs in sorted {
            if let top = obs.topCandidates(1).first {
                print(top.string)
            }
        }
    }

    if (i + 1) % 20 == 0 || (i + 1) == totalPages {
        fputs("   → OCR \(i + 1)/\(totalPages) trang...\n", stderr)
    }
}
