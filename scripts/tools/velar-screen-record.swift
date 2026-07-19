import AVFoundation
import CoreGraphics
import CoreMedia
import Foundation
import ScreenCaptureKit

private final class StopGate: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<Void, Never>?
  private var stopped = false

  func wait() async {
    await withCheckedContinuation { continuation in
      lock.lock()
      if stopped {
        lock.unlock()
        continuation.resume()
        return
      }
      self.continuation = continuation
      lock.unlock()
    }
  }

  func stop() {
    lock.lock()
    guard !stopped else {
      lock.unlock()
      return
    }
    stopped = true
    let continuation = continuation
    self.continuation = nil
    lock.unlock()
    continuation?.resume()
  }
}

private final class RecordingDelegate: NSObject, SCRecordingOutputDelegate, SCStreamDelegate,
  @unchecked Sendable
{
  private let finishGate = StopGate()
  private(set) var failure: Error?

  func recordingOutputDidStartRecording(_ recordingOutput: SCRecordingOutput) {
    print("recording-started")
  }

  func recordingOutput(_ recordingOutput: SCRecordingOutput, didFailWithError error: Error) {
    failure = error
    fputs("recording-failed: \(error.localizedDescription)\n", stderr)
    finishGate.stop()
  }

  func recordingOutputDidFinishRecording(_ recordingOutput: SCRecordingOutput) {
    print("recording-finished")
    finishGate.stop()
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    failure = error
    fputs("capture-failed: \(error.localizedDescription)\n", stderr)
    finishGate.stop()
  }

  func waitUntilFinished() async {
    await finishGate.wait()
  }
}

private struct Arguments {
  let outputURL: URL
  let durationSeconds: Double

  static func parse() throws -> Arguments {
    let values = Array(CommandLine.arguments.dropFirst())
    guard let outputIndex = values.firstIndex(of: "--output"), values.indices.contains(outputIndex + 1)
    else {
      throw NSError(
        domain: "VelarScreenRecord",
        code: 1,
        userInfo: [NSLocalizedDescriptionKey: "用法：velar-screen-record.swift --output <mp4> [--duration <seconds>]"]
      )
    }
    let duration = values.firstIndex(of: "--duration").flatMap { index in
      values.indices.contains(index + 1) ? Double(values[index + 1]) : nil
    } ?? 600
    guard duration > 0 else {
      throw NSError(
        domain: "VelarScreenRecord",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "录制时长必须大于 0 秒。"]
      )
    }
    return Arguments(
      outputURL: URL(fileURLWithPath: values[outputIndex + 1]).standardizedFileURL,
      durationSeconds: duration
    )
  }
}

@main
private struct VelarScreenRecorder {
  static func main() async {
    do {
      let arguments = try Arguments.parse()
      try FileManager.default.createDirectory(
        at: arguments.outputURL.deletingLastPathComponent(),
        withIntermediateDirectories: true
      )
      if FileManager.default.fileExists(atPath: arguments.outputURL.path) {
        try FileManager.default.removeItem(at: arguments.outputURL)
      }

      let content = try await SCShareableContent.excludingDesktopWindows(
        false,
        onScreenWindowsOnly: true
      )
      guard
        let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() })
          ?? content.displays.first
      else {
        throw NSError(
          domain: "VelarScreenRecord",
          code: 3,
          userInfo: [NSLocalizedDescriptionKey: "没有找到可录制的显示器。"]
        )
      }

      let streamConfiguration = SCStreamConfiguration()
      streamConfiguration.width = display.width
      streamConfiguration.height = display.height
      streamConfiguration.minimumFrameInterval = CMTime(value: 1, timescale: 30)
      streamConfiguration.queueDepth = 5
      streamConfiguration.pixelFormat = kCVPixelFormatType_32BGRA
      streamConfiguration.showsCursor = true
      streamConfiguration.showMouseClicks = true
      streamConfiguration.capturesAudio = true
      streamConfiguration.excludesCurrentProcessAudio = false
      streamConfiguration.sampleRate = 48_000
      streamConfiguration.channelCount = 2
      streamConfiguration.captureMicrophone = false

      let filter = SCContentFilter(
        display: display,
        excludingApplications: [],
        exceptingWindows: []
      )
      let delegate = RecordingDelegate()
      let stream = SCStream(filter: filter, configuration: streamConfiguration, delegate: delegate)
      let outputConfiguration = SCRecordingOutputConfiguration()
      outputConfiguration.outputURL = arguments.outputURL
      outputConfiguration.outputFileType = .mp4
      outputConfiguration.videoCodecType = .h264
      let recordingOutput = SCRecordingOutput(
        configuration: outputConfiguration,
        delegate: delegate
      )
      try stream.addRecordingOutput(recordingOutput)

      let stopGate = StopGate()
      signal(SIGINT, SIG_IGN)
      signal(SIGTERM, SIG_IGN)
      let interruptSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: .global())
      let terminateSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
      interruptSource.setEventHandler { stopGate.stop() }
      terminateSource.setEventHandler { stopGate.stop() }
      interruptSource.resume()
      terminateSource.resume()

      try await stream.startCapture()
      print("output=\(arguments.outputURL.path)")
      print("capturing-system-audio=true")
      print("maximum-duration=\(arguments.durationSeconds)")

      Task {
        try? await Task.sleep(for: .seconds(arguments.durationSeconds))
        stopGate.stop()
      }
      await stopGate.wait()
      try await stream.stopCapture()
      await delegate.waitUntilFinished()
      interruptSource.cancel()
      terminateSource.cancel()

      if let failure = delegate.failure { throw failure }
    } catch {
      fputs("velar-screen-record failed: \(error.localizedDescription)\n", stderr)
      Foundation.exit(1)
    }
  }
}
