import UIKit
import UserNotifications
import PushKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import livekit_react_native

@main
class AppDelegate: RCTAppDelegate {
  override func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey : Any]? = nil) -> Bool {
    // Calls: LiveKit's WebRTC setup, before React Native starts.
    LivekitReactNative.setup()
    // Notifications: tapping one, or one arriving while YaysApp is open, comes through here.
    UNUserNotificationCenter.current().delegate = self
    // Calls ring on the phone's call screen (CallKit), woken by VoIP pushes even when YaysApp is closed.
    RNCallKeep.setup(["appName": "YaysApp", "supportsVideo": true, "maximumCallGroups": "1", "maximumCallsPerCallGroup": "1", "includesCallsInRecents": false])
    RNVoipPushNotificationManager.voipRegistration()

    self.moduleName = "YaysApp"
    self.dependencyProvider = RCTAppDependencyProvider()

    // You can add your custom initial props in the dictionary below.
    // They will be passed down to the ViewController used by React Native.
    self.initialProps = [:]

    // The window comes from SceneDelegate, so RCTAppDelegate must not make its own.
    self.automaticallyLoadReactNativeWindow = false
    let launched = super.application(application, didFinishLaunchingWithOptions: launchOptions)
    // A silent push can start YaysApp in the background, where there may be no window: run the JavaScript anyway.
    if launchOptions?[.remoteNotification] != nil { startReactNative(launchOptions: launchOptions) }
    return launched
  }

  // ---- Starting React Native: once, with the window or before it (calls and silent pushes) ----
  private var reactRoot: UIViewController?

  @discardableResult
  func startReactNative(launchOptions: [AnyHashable: Any]? = nil) -> UIViewController {
    if let reactRoot { return reactRoot }
    let view = rootViewFactory().view(withModuleName: moduleName ?? "YaysApp", initialProperties: initialProps, launchOptions: launchOptions)
    let controller: UIViewController = createRootViewController()
    setRootView(view, toRootViewController: controller)
    reactRoot = controller
    return controller
  }

  /** Called by SceneDelegate when the app's window is there. */
  func showReactNative(in sceneWindow: UIWindow, launchOptions: [UIApplication.LaunchOptionsKey: Any]) {
    // React Native and the libraries look for the window here.
    self.window = sceneWindow
    // React Native measures the window as it starts, so the window is shown first (with the launch screen).
    if reactRoot == nil {
      sceneWindow.rootViewController = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController() ?? UIViewController()
      sceneWindow.makeKeyAndVisible()
    }
    sceneWindow.rootViewController = startReactNative(launchOptions: launchOptions)
    sceneWindow.makeKeyAndVisible()
  }

  // ---- Notifications (Apple's push service), passed on to the app's JavaScript ----
  // RCTAppDelegate already has these (empty or default), so ours override them.
  override func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    RNCPushNotificationIOS.didRegisterForRemoteNotifications(withDeviceToken: deviceToken)
  }
  override func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    RNCPushNotificationIOS.didFailToRegisterForRemoteNotificationsWithError(error as NSError)
  }
  /** Silent pushes ("read on another device", "the call stopped ringing"). */
  override func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any], fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
    RNCPushNotificationIOS.didReceiveRemoteNotification(userInfo, fetchCompletionHandler: completionHandler)
  }

  // ---- yaysapp:// links (Facebook sign-in comes back this way). SceneDelegate gets them now; kept as a fallback. ----
  override func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
    RCTLinkingManager.application(app, open: url, options: options)
  }

  // ---- Links to the web app that open YaysApp (Associated Domains: invites, circles, posts, events) ----
  override func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
    RCTLinkingManager.application(application, continue: userActivity, restorationHandler: restorationHandler)
  }

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}

// ---- Calls: VoIP pushes (PushKit) shown on the phone's call screen (CallKit) ----
extension AppDelegate: PKPushRegistryDelegate {
  /** The VoIP token: the app's JavaScript gives it to the server. */
  func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
    RNVoipPushNotificationManager.didUpdate(pushCredentials, forType: type.rawValue)
  }
  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {}

  /**
   * A ring (or the end of one). Apple ends apps that don't show every VoIP push on the call screen straight away,
   * so this happens here, before any JavaScript runs. The id is the call's own (see callUuid in @yays/shared).
   */
  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
    let d = payload.dictionaryPayload
    let uuid = (d["uuid"] as? String) ?? UUID().uuidString
    let caller = (d["caller"] as? String) ?? "YaysApp"
    let video = (d["media"] as? String) == "video"
    RNVoipPushNotificationManager.didReceiveIncomingPush(with: payload, forType: type.rawValue)
    RNCallKeep.reportNewIncomingCall(uuid, handle: caller, handleType: "generic", hasVideo: video, localizedCallerName: caller,
                                     supportsHolding: false, supportsDTMF: false, supportsGrouping: false, supportsUngrouping: false,
                                     fromPushKit: true, payload: d as? [String: Any], withCompletionHandler: completion)
    // The call stopped ringing (answered elsewhere, missed, the caller hung up): take it off the screen.
    if (d["type"] as? String) == "call_end" {
      RNCallKeep.endCall(withUUID: uuid, reason: 2)
    }
    // YaysApp may have been closed, with no window: the JavaScript still has to run to answer or decline.
    startReactNative()
  }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
  /** Tapped a notification: the app opens the chat or the call. */
  @objc(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:)
  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
    RNCPushNotificationIOS.didReceive(response)
    completionHandler()
  }
  /** While YaysApp is open the server doesn't send notifications; one that slips through still shows as a banner. */
  @objc(userNotificationCenter:willPresentNotification:withCompletionHandler:)
  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
    completionHandler([.banner, .sound, .list])
  }
}
