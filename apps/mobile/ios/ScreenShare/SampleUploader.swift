// Based on the Jitsi Meet SDK screen-sharing sample (Apache License 2.0), as recommended by LiveKit's React Native SDK.
import Foundation
import ReplayKit

private enum Constants {
  static let bufferMaxLength = 10240
}

/// Sends screen frames to the app as JPEGs, framed the way react-native-webrtc's ScreenCapturer reads them (an
/// HTTP-style message with Content-Length and Buffer-Width/Height/Orientation headers). One frame at a time:
/// frames that arrive while one is still going out are dropped.
final class SampleUploader {
  private static let imageContext = CIContext(options: nil)

  @Atomic private var isReady = false
  private let connection: SocketConnection
  private var dataToSend: Data?
  private var byteIndex = 0
  private let serialQueue = DispatchQueue(label: "com.indexx.yaysapp.ScreenShare.uploader")

  init(connection: SocketConnection) {
    self.connection = connection
    setupConnection()
  }

  @discardableResult
  func send(sample buffer: CMSampleBuffer) -> Bool {
    guard isReady else { return false }
    isReady = false
    dataToSend = prepare(sample: buffer)
    byteIndex = 0
    serialQueue.async { [weak self] in self?.sendDataChunk() }
    return true
  }
}

private extension SampleUploader {
  func setupConnection() {
    connection.didOpen = { [weak self] in self?.isReady = true }
    connection.streamHasSpaceAvailable = { [weak self] in
      self?.serialQueue.async {
        if let sent = self?.sendDataChunk() { self?.isReady = !sent }
      }
    }
  }

  /// Writes the next piece of the current frame; false when there is nothing left to send.
  @discardableResult
  func sendDataChunk() -> Bool {
    guard let data = dataToSend else { return false }
    var bytesLeft = data.count - byteIndex
    var length = min(bytesLeft, Constants.bufferMaxLength)
    length = data[byteIndex..<(byteIndex + length)].withUnsafeBytes { raw in
      guard let ptr = raw.bindMemory(to: UInt8.self).baseAddress else { return 0 }
      return connection.writeToStream(buffer: ptr, maxLength: length)
    }
    if length > 0 {
      byteIndex += length
      bytesLeft -= length
      if bytesLeft == 0 {
        dataToSend = nil
        byteIndex = 0
      }
    }
    return true
  }

  func prepare(sample buffer: CMSampleBuffer) -> Data? {
    guard let imageBuffer = CMSampleBufferGetImageBuffer(buffer) else { return nil }
    CVPixelBufferLockBaseAddress(imageBuffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(imageBuffer, .readOnly) }

    // Half size: plenty for a phone screen on a call, and a quarter of the bytes.
    let scale = 2
    let width = CVPixelBufferGetWidth(imageBuffer) / scale
    let height = CVPixelBufferGetHeight(imageBuffer) / scale
    let orientation = CMGetAttachment(buffer, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil)?.uintValue ?? 0
    let transform = CGAffineTransform(scaleX: 1.0 / CGFloat(scale), y: 1.0 / CGFloat(scale))
    guard let jpeg = jpegData(from: imageBuffer, transform: transform) else { return nil }

    let message = CFHTTPMessageCreateResponse(nil, 200, nil, kCFHTTPVersion1_1).takeRetainedValue()
    CFHTTPMessageSetHeaderFieldValue(message, "Content-Length" as CFString, String(jpeg.count) as CFString)
    CFHTTPMessageSetHeaderFieldValue(message, "Buffer-Width" as CFString, String(width) as CFString)
    CFHTTPMessageSetHeaderFieldValue(message, "Buffer-Height" as CFString, String(height) as CFString)
    CFHTTPMessageSetHeaderFieldValue(message, "Buffer-Orientation" as CFString, String(orientation) as CFString)
    CFHTTPMessageSetBody(message, jpeg as CFData)
    return CFHTTPMessageCopySerializedMessage(message)?.takeRetainedValue() as Data?
  }

  func jpegData(from buffer: CVPixelBuffer, transform: CGAffineTransform) -> Data? {
    let image = CIImage(cvPixelBuffer: buffer).transformed(by: transform)
    guard let colorSpace = image.colorSpace else { return nil }
    let options: [CIImageRepresentationOption: Float] = [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 1.0]
    return SampleUploader.imageContext.jpegRepresentation(of: image, colorSpace: colorSpace, options: options)
  }
}
