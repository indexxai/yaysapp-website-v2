// Based on the Jitsi Meet SDK screen-sharing sample (Apache License 2.0), as recommended by LiveKit's React Native SDK.
import ReplayKit

/// YaysApp's Broadcast Upload Extension: iOS starts it when someone taps Start Broadcast on Apple's sheet (opened by
/// the app's Share screen button), and hands it the whole screen while the broadcast lasts.
final class SampleHandler: RPBroadcastSampleHandler {
  /// The App Group YaysApp and this extension share (both entitlements files, and RTCAppGroupIdentifier in the app).
  private static let appGroup = "group.com.indexx.yaysapp"

  private var connection: SocketConnection?
  private var uploader: SampleUploader?
  private var frameCount = 0

  private var socketFilePath: String {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup)?
      .appendingPathComponent("rtc_SSFD").path ?? ""
  }

  override init() {
    super.init()
    if let c = SocketConnection(filePath: socketFilePath) {
      connection = c
      c.didClose = { [weak self] error in
        // The app stopped sharing (or ended the call): end the broadcast too, which clears the red status bar.
        let reason = error ?? NSError(domain: RPRecordingErrorDomain, code: 10001, userInfo: [NSLocalizedDescriptionKey: "Screen sharing stopped."])
        self?.finishBroadcastWithError(reason)
      }
      uploader = SampleUploader(connection: c)
    }
  }

  override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
    frameCount = 0
    DarwinNotificationCenter.shared.post(.broadcastStarted)
    openConnection()
  }

  override func broadcastFinished() {
    DarwinNotificationCenter.shared.post(.broadcastStopped)
    connection?.close()
  }

  override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
    guard sampleBufferType == .video else { return }
    // About 20 frames a second is plenty for a shared screen, and keeps the extension under its memory limit.
    frameCount += 1
    if frameCount % 3 == 0 { uploader?.send(sample: sampleBuffer) }
  }

  /// The app starts listening a moment after the broadcast starts, so keep trying until it answers.
  private func openConnection() {
    let queue = DispatchQueue(label: "com.indexx.yaysapp.ScreenShare.connect")
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: .milliseconds(100), leeway: .milliseconds(500))
    timer.setEventHandler { [weak self] in
      guard self?.connection?.open() == true else { return }
      timer.cancel()
    }
    timer.resume()
  }
}
