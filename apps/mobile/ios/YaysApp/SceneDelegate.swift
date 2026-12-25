import UIKit
import React

/// The app's one window. Apple requires the UIScene life cycle for apps built with the iOS 27 SDK; without it they
/// stop at launch. React Native supports this itself from 0.88: when upgrading, this can follow its template.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene,
          let appDelegate = UIApplication.shared.delegate as? AppDelegate else { return }
    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.showReactNative(in: window, launchOptions: Self.launchOptions(from: connectionOptions))
  }

  /** The window changed size (turned, folded, unfolded): React Native measures it again. */
  func windowScene(_ windowScene: UIWindowScene, didUpdate previousCoordinateSpace: UICoordinateSpace,
                   interfaceOrientation previousInterfaceOrientation: UIInterfaceOrientation,
                   traitCollection previousTraitCollection: UITraitCollection) {
    NotificationCenter.default.post(name: NSNotification.Name("RCTWindowFrameDidChangeNotification"), object: self)
  }

  // ---- Links while YaysApp is running. With scenes, iOS sends them here and not to the app delegate. ----
  /** yaysapp:// (Facebook sign-in comes back this way). */
  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let url = URLContexts.first?.url else { return }
    RCTLinkingManager.application(UIApplication.shared, open: url, options: [:])
  }
  /** Links to the web app (Associated Domains). */
  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    RCTLinkingManager.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  /** What opened YaysApp, in the form Linking.getInitialURL() and getInitialNotification() read. */
  private static func launchOptions(from options: UIScene.ConnectionOptions) -> [UIApplication.LaunchOptionsKey: Any] {
    var result: [UIApplication.LaunchOptionsKey: Any] = [:]
    if let url = options.urlContexts.first?.url { result[.url] = url }
    if let activity = options.userActivities.first {
      result[.userActivityDictionary] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ] as [String: Any]
    }
    if let tapped = options.notificationResponse { result[.remoteNotification] = tapped.notification.request.content.userInfo }
    return result
  }
}
