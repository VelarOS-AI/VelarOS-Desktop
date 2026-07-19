import AVFoundation
import Foundation

private struct KeepRange {
  let start: Double
  let end: Double
}

private struct Arguments {
  let inputURL: URL
  let outputURL: URL
  let keepRanges: [KeepRange]

  static func parse() throws -> Arguments {
    let values = Array(CommandLine.arguments.dropFirst())
    func value(after flag: String) -> String? {
      guard let index = values.firstIndex(of: flag), values.indices.contains(index + 1) else {
        return nil
      }
      return values[index + 1]
    }

    guard let input = value(after: "--input"), let output = value(after: "--output"),
      let keep = value(after: "--keep")
    else {
      throw NSError(
        domain: "VelarVideoCut",
        code: 1,
        userInfo: [
          NSLocalizedDescriptionKey:
            "用法：velar-video-cut --input <mp4> --output <mp4> --keep <start-end,start-end>"
        ]
      )
    }

    let ranges = try keep.split(separator: ",").map { rawRange -> KeepRange in
      let bounds = rawRange.split(separator: "-", maxSplits: 1)
      guard bounds.count == 2, let start = Double(bounds[0]), let end = Double(bounds[1]),
        start >= 0, end > start
      else {
        throw NSError(
          domain: "VelarVideoCut",
          code: 2,
          userInfo: [NSLocalizedDescriptionKey: "无效保留区间：\(rawRange)"]
        )
      }
      return KeepRange(start: start, end: end)
    }
    guard !ranges.isEmpty else {
      throw NSError(
        domain: "VelarVideoCut",
        code: 3,
        userInfo: [NSLocalizedDescriptionKey: "至少需要一个保留区间。"]
      )
    }
    for (previous, current) in zip(ranges, ranges.dropFirst()) where current.start < previous.end {
      throw NSError(
        domain: "VelarVideoCut",
        code: 4,
        userInfo: [NSLocalizedDescriptionKey: "保留区间必须按时间排序且不能重叠。"]
      )
    }

    return Arguments(
      inputURL: URL(fileURLWithPath: input).standardizedFileURL,
      outputURL: URL(fileURLWithPath: output).standardizedFileURL,
      keepRanges: ranges
    )
  }
}

@main
private struct VelarVideoCut {
  static func main() async {
    do {
      let arguments = try Arguments.parse()
      let asset = AVURLAsset(url: arguments.inputURL)
      let sourceDuration = try await asset.load(.duration)
      let sourceDurationSeconds = sourceDuration.seconds
      let composition = AVMutableComposition()
      let mediaTypes: [AVMediaType] = [.video, .audio]
      var destinationCursor = CMTime.zero

      for mediaType in mediaTypes {
        let sourceTracks = try await asset.loadTracks(withMediaType: mediaType)
        for sourceTrack in sourceTracks {
          guard
            let destinationTrack = composition.addMutableTrack(
              withMediaType: mediaType,
              preferredTrackID: kCMPersistentTrackID_Invalid
            )
          else {
            throw NSError(
              domain: "VelarVideoCut",
              code: 5,
              userInfo: [NSLocalizedDescriptionKey: "无法创建 \(mediaType.rawValue) 合成轨道。"]
            )
          }
          var trackCursor = CMTime.zero
          for range in arguments.keepRanges {
            let boundedEnd = min(range.end, sourceDurationSeconds)
            guard boundedEnd > range.start else { continue }
            let sourceRange = CMTimeRange(
              start: CMTime(seconds: range.start, preferredTimescale: 600),
              end: CMTime(seconds: boundedEnd, preferredTimescale: 600)
            )
            try destinationTrack.insertTimeRange(sourceRange, of: sourceTrack, at: trackCursor)
            trackCursor = trackCursor + sourceRange.duration
          }
          if mediaType == .video {
            destinationTrack.preferredTransform = try await sourceTrack.load(.preferredTransform)
          }
          destinationCursor = max(destinationCursor, trackCursor)
        }
      }

      guard destinationCursor > .zero else {
        throw NSError(
          domain: "VelarVideoCut",
          code: 6,
          userInfo: [NSLocalizedDescriptionKey: "保留区间没有可导出的媒体内容。"]
        )
      }
      try FileManager.default.createDirectory(
        at: arguments.outputURL.deletingLastPathComponent(),
        withIntermediateDirectories: true
      )
      if FileManager.default.fileExists(atPath: arguments.outputURL.path) {
        try FileManager.default.removeItem(at: arguments.outputURL)
      }
      guard
        let exporter = AVAssetExportSession(
          asset: composition,
          presetName: AVAssetExportPresetHighestQuality
        )
      else {
        throw NSError(
          domain: "VelarVideoCut",
          code: 7,
          userInfo: [NSLocalizedDescriptionKey: "无法创建视频导出会话。"]
        )
      }
      try await exporter.export(to: arguments.outputURL, as: .mp4)
      print("output=\(arguments.outputURL.path)")
      print("duration=\(destinationCursor.seconds)")
      print("segments=\(arguments.keepRanges.count)")
    } catch {
      fputs("velar-video-cut failed: \(error.localizedDescription)\n", stderr)
      Foundation.exit(1)
    }
  }
}
