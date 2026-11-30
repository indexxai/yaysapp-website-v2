// Based on the Jitsi Meet SDK screen-sharing sample (Apache License 2.0), as recommended by LiveKit's React Native SDK.
import Foundation

/// Names YaysBroadcast (in the app) listens for.
enum DarwinNotification: String {
  case broadcastStarted = "iOS_BroadcastStarted"
  case broadcastStopped = "iOS_BroadcastStopped"
}

/// Darwin notifications cross from this extension to the app, which run as separate processes.
final class DarwinNotificationCenter {
  static let shared = DarwinNotificationCenter()
  private let center = CFNotificationCenterGetDarwinNotifyCenter()

  func post(_ name: DarwinNotification) {
    CFNotificationCenterPostNotification(center, CFNotificationName(rawValue: name.rawValue as CFString), nil, nil, true)
  }
}
