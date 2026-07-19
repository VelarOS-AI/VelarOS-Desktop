import AVFoundation
import Foundation

private struct KeepRange {
  var start: Double
  var end: Double
}

private struct Arguments {
  let inputURLs: [URL]
  let outputURL: URL
  let thresholdDB: Double
  let padBefore: Double
  let padAfter: Double

  static func parse() throws -> Arguments {
    let values = Array(CommandLine.arguments.dropFirst())
    var inputs: [URL] = []
    var output: URL?
    var thresholdDB = -48.0
    var padBefore = 1.5
    var padAfter = 2.0
    var index = 0

    while index < values.count {
      let flag = values[index]
      guard values.indices.contains(index + 1) else {
        throw NSError(
          domain: "VelarVideoAutocut",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "参数缺少值：\(flag)"]
        )
      }
      let value = values[index + 1]
      switch flag {
        case "--input":
          inputs.append(URL(fileURLWithPath: value).standardizedFileURL)
        case "--output":
          output = URL(fileURLWithPath: value).standardizedFileURL
        case "--threshold-db":
          guard let parsed = Double(value) else { throw invalidNumber(flag, value) }
          thresholdDB = parsed
        case "--pad-before":
          guard let parsed = Double(value), parsed >= 0 else { throw invalidNumber(flag, value) }
          padBefore = parsed
        case "--pad-after":
          guard let parsed = Double(value), parsed >= 0 else { throw invalidNumber(flag, value) }
          padAfter = parsed
        default:
          throw NSError(
            domain: "VelarVideoAutocut",
            code: 2,
            userInfo: [NSLocalizedDescriptionKey: "未知参数：\(flag)"]
          )
      }
      index += 2
    }

    guard !inputs.isEmpty, let output else {
      throw NSError(
        domain: "VelarVideoAutocut",
        code: 3,
        userInfo: [
          NSLocalizedDescriptionKey:
            "用法：velar-video-autocut --input <mp4> [--input <mp4>] --output <mp4>"
        ]
      )
    }
    return Arguments(
      inputURLs: inputs,
      outputURL: output,
      thresholdDB: thresholdDB,
      padBefore: padBefore,
      padAfter: padAfter
    )
  }

  private static func invalidNumber(_ flag: String, _ value: String) -> NSError {
    NSError(
      domain: "VelarVideoAutocut",
      code: 4,
      userInfo: [NSLocalizedDescriptionKey: "无效数值：\(flag) \(value)"]
    )
  }
}

private func audibleRanges(
  asset: AVURLAsset,
  duration: Double,
  thresholdDB: Double,
  padBefore: Double,
  padAfter: Double
) async throws -> [KeepRange] {
  guard let audioTrack = try await asset.loadTracks(withMediaType: .audio).first else {
    return [KeepRange(start: 0, end: duration)]
  }
  let reader = try AVAssetReader(asset: asset)
  let output = AVAssetReaderTrackOutput(
    track: audioTrack,
    outputSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM,
      AVLinearPCMBitDepthKey: 16,
      AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsNonInterleaved: false,
    ]
  )
  output.alwaysCopiesSampleData = false
  guard reader.canAdd(output) else {
    throw NSError(
      domain: "VelarVideoAutocut",
      code: 5,
      userInfo: [NSLocalizedDescriptionKey: "无法读取录屏音轨。"]
    )
  }
  reader.add(output)
  guard reader.startReading() else {
    throw reader.error
      ?? NSError(
        domain: "VelarVideoAutocut",
        code: 6,
        userInfo: [NSLocalizedDescriptionKey: "音轨读取启动失败。"]
      )
  }

  let threshold = pow(10.0, thresholdDB / 20.0) * Double(Int16.max)
  var raw: [KeepRange] = []
  while let sample = output.copyNextSampleBuffer() {
    guard let block = CMSampleBufferGetDataBuffer(sample) else { continue }
    let length = CMBlockBufferGetDataLength(block)
    guard length >= MemoryLayout<Int16>.size else { continue }
    var bytes = Data(count: length)
    let copyStatus = bytes.withUnsafeMutableBytes { buffer in
      CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: buffer.baseAddress!)
    }
    guard copyStatus == kCMBlockBufferNoErr else { continue }

    let rms = bytes.withUnsafeBytes { buffer -> Double in
      let samples = buffer.bindMemory(to: Int16.self)
      guard !samples.isEmpty else { return 0 }
      var sum = 0.0
      for value in samples {
        let normalized = Double(value)
        sum += normalized * normalized
      }
      return sqrt(sum / Double(samples.count))
    }
    guard rms >= threshold else { continue }

    let start = max(0, CMSampleBufferGetPresentationTimeStamp(sample).seconds)
    let sampleDuration = CMSampleBufferGetDuration(sample)
    let end: Double
    if sampleDuration.isValid && sampleDuration.isNumeric && sampleDuration.seconds > 0 {
      end = start + sampleDuration.seconds
    } else {
      end = start + 0.1
    }
    raw.append(KeepRange(start: start, end: min(duration, end)))
  }
  if reader.status == .failed {
    throw reader.error
      ?? NSError(
        domain: "VelarVideoAutocut",
        code: 7,
        userInfo: [NSLocalizedDescriptionKey: "音轨读取失败。"]
      )
  }
  guard !raw.isEmpty else {
    return [KeepRange(start: 0, end: duration)]
  }

  let padded = raw.map {
    KeepRange(start: max(0, $0.start - padBefore), end: min(duration, $0.end + padAfter))
  }
  var merged: [KeepRange] = []
  for range in padded {
    if let last = merged.last, range.start <= last.end {
      merged[merged.count - 1].end = max(last.end, range.end)
    } else {
      merged.append(range)
    }
  }

  // 开场和收尾保留完整上下文，避免第一句或最后一个界面动作显得突兀。
  if merged[0].start < 8 { merged[0].start = 0 }
  if duration - merged[merged.count - 1].end < 8 {
    merged[merged.count - 1].end = duration
  }
  return merged
}

@main
private struct VelarVideoAutocut {
  static func main() async {
    do {
      let arguments = try Arguments.parse()
      let composition = AVMutableComposition()
      guard
        let destinationVideo = composition.addMutableTrack(
          withMediaType: .video,
          preferredTrackID: kCMPersistentTrackID_Invalid
        ),
        let destinationAudio = composition.addMutableTrack(
          withMediaType: .audio,
          preferredTrackID: kCMPersistentTrackID_Invalid
        )
      else {
        throw NSError(
          domain: "VelarVideoAutocut",
          code: 8,
          userInfo: [NSLocalizedDescriptionKey: "无法创建合成轨道。"]
        )
      }

      var cursor = CMTime.zero
      var segmentCount = 0
      var transformSet = false
      for inputURL in arguments.inputURLs {
        let asset = AVURLAsset(url: inputURL)
        let duration = try await asset.load(.duration).seconds
        let videoTrack = try await asset.loadTracks(withMediaType: .video).first
        let audioTrack = try await asset.loadTracks(withMediaType: .audio).first
        guard let videoTrack else {
          throw NSError(
            domain: "VelarVideoAutocut",
            code: 9,
            userInfo: [NSLocalizedDescriptionKey: "录屏缺少视频轨：\(inputURL.lastPathComponent)"]
          )
        }
        let ranges = try await audibleRanges(
          asset: asset,
          duration: duration,
          thresholdDB: arguments.thresholdDB,
          padBefore: arguments.padBefore,
          padAfter: arguments.padAfter
        )
        print("input=\(inputURL.path)")
        let keepDescription = ranges
          .map { String(format: "%.2f-%.2f", $0.start, $0.end) }
          .joined(separator: ",")
        print("keep=\(keepDescription)")

        if !transformSet {
          destinationVideo.preferredTransform = try await videoTrack.load(.preferredTransform)
          transformSet = true
        }
        for range in ranges {
          let sourceRange = CMTimeRange(
            start: CMTime(seconds: range.start, preferredTimescale: 600),
            end: CMTime(seconds: range.end, preferredTimescale: 600)
          )
          try destinationVideo.insertTimeRange(sourceRange, of: videoTrack, at: cursor)
          if let audioTrack {
            try destinationAudio.insertTimeRange(sourceRange, of: audioTrack, at: cursor)
          }
          cursor = cursor + sourceRange.duration
          segmentCount += 1
        }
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
          domain: "VelarVideoAutocut",
          code: 10,
          userInfo: [NSLocalizedDescriptionKey: "无法创建视频导出会话。"]
        )
      }
      try await exporter.export(to: arguments.outputURL, as: .mp4)
      print("output=\(arguments.outputURL.path)")
      print("duration=\(cursor.seconds)")
      print("segments=\(segmentCount)")
    } catch {
      fputs("velar-video-autocut failed: \(error.localizedDescription)\n", stderr)
      Foundation.exit(1)
    }
  }
}
