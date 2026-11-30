// Sharing the iPhone's screen in a call (QA #17).
//
// iOS only lets an app record the whole screen through a Broadcast Upload Extension (ScreenShare/, a separate
// process). This module is the app's side of it, for the JavaScript in src/calls/session.ts:
//   - showPicker(): opens Apple's "Screen Broadcast" sheet with YaysApp's extension already chosen;
//   - events "broadcastStarted" / "broadcastStopped": the extension says so with Darwin notifications, so the app
//     publishes the screen only once the person taps Start Broadcast, and stops when they stop it from the status bar.
// The frames themselves go from the extension to WebRTC over a socket in the shared App Group (react-native-webrtc's
// ScreenCapturer); this module doesn't touch them.

#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <ReplayKit/ReplayKit.h>

@interface YaysBroadcast : RCTEventEmitter <RCTBridgeModule>
- (void)fire:(NSString *)darwinName;
@end

static NSString *const kStarted = @"iOS_BroadcastStarted";
static NSString *const kStopped = @"iOS_BroadcastStopped";

static void onDarwinNotification(CFNotificationCenterRef center, void *observer, CFNotificationName name, const void *object, CFDictionaryRef userInfo) {
  YaysBroadcast *module = (__bridge YaysBroadcast *)observer;
  NSString *n = [(__bridge NSString *)name copy];
  dispatch_async(dispatch_get_main_queue(), ^{ [module fire:n]; });
}

@implementation YaysBroadcast {
  BOOL _listening;
}

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup { return NO; }

- (NSArray<NSString *> *)supportedEvents { return @[ @"broadcastStarted", @"broadcastStopped" ]; }

- (void)startObserving {
  if (_listening) return;
  _listening = YES;
  CFNotificationCenterRef c = CFNotificationCenterGetDarwinNotifyCenter();
  CFNotificationCenterAddObserver(c, (__bridge const void *)self, onDarwinNotification, (__bridge CFStringRef)kStarted, NULL, CFNotificationSuspensionBehaviorDeliverImmediately);
  CFNotificationCenterAddObserver(c, (__bridge const void *)self, onDarwinNotification, (__bridge CFStringRef)kStopped, NULL, CFNotificationSuspensionBehaviorDeliverImmediately);
}

- (void)stopObserving {
  if (!_listening) return;
  _listening = NO;
  CFNotificationCenterRemoveEveryObserver(CFNotificationCenterGetDarwinNotifyCenter(), (__bridge const void *)self);
}

- (void)dealloc {
  CFNotificationCenterRemoveEveryObserver(CFNotificationCenterGetDarwinNotifyCenter(), (__bridge const void *)self);
}

- (void)fire:(NSString *)darwinName {
  if (!_listening) return;
  [self sendEventWithName:([darwinName isEqualToString:kStarted] ? @"broadcastStarted" : @"broadcastStopped") body:@{}];
}

RCT_EXPORT_METHOD(showPicker : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  NSString *extension = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"RTCScreenSharingExtension"];
  if (extension.length == 0) {
    reject(@"no_extension", @"Screen sharing isn't set up in this build.", nil);
    return;
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    RPSystemBroadcastPickerView *picker = [[RPSystemBroadcastPickerView alloc] initWithFrame:CGRectMake(0, 0, 44, 44)];
    picker.preferredExtension = extension;
    picker.showsMicrophoneButton = NO;
    UIButton *button = nil;
    for (UIView *v in picker.subviews) {
      if ([v isKindOfClass:[UIButton class]]) button = (UIButton *)v;
    }
    if (!button) {
      reject(@"no_picker", @"Couldn't open Apple's screen broadcast sheet.", nil);
      return;
    }
    [button sendActionsForControlEvents:UIControlEventAllTouchEvents];
    resolve(nil);
  });
}

@end
