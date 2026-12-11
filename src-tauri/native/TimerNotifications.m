#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

typedef void (*ActionHandler)(const char *, double);
typedef void (*DeliveryHandler)(void *, const char *);

API_AVAILABLE(macos(10.14))
@interface EpizenTimerNotifications : NSObject <UNUserNotificationCenterDelegate>
@property(nonatomic) ActionHandler handle;
@end

@implementation EpizenTimerNotifications
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
        willPresentNotification:(UNNotification *)notification
          withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    // The workspace already shows the timer prompt while Epizen is frontmost.
    if (@available(macOS 11.0, *)) {
        BOOL preview = [notification.request.content.userInfo[@"preview"] boolValue];
        completion(preview ? UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList : UNNotificationPresentationOptionList);
    } else {
        completion(0);
    }
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
 didReceiveNotificationResponse:(UNNotificationResponse *)response
          withCompletionHandler:(void (^)(void))completion {
    NSString *action = response.actionIdentifier;
    if ([action isEqualToString:UNNotificationDefaultActionIdentifier]) action = @"open";
    NSNumber *round = response.notification.request.content.userInfo[@"round"];
    self.handle(action.UTF8String, round.doubleValue);
    completion();
}
@end

static EpizenTimerNotifications *delegate API_AVAILABLE(macos(10.14));

void epizen_install_notifications(ActionHandler handle) {
    // The notification center requires a bundled application. Cargo tests run unbundled.
    if (@available(macOS 10.14, *)) {
        if (![NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"]) return;
        delegate = [EpizenTimerNotifications new];
        delegate.handle = handle;
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        center.delegate = delegate;
        UNNotificationAction *start = [UNNotificationAction actionWithIdentifier:@"start-break" title:@"Start break" options:0];
        UNNotificationAction *skip = [UNNotificationAction actionWithIdentifier:@"skip-break" title:@"Skip" options:0];
        UNNotificationCategory *ready = [UNNotificationCategory categoryWithIdentifier:@"break-ready" actions:@[start, skip] intentIdentifiers:@[] options:0];
        [center setNotificationCategories:[NSSet setWithObject:ready]];
    }
}

void epizen_notify(const char *title, const char *subtitle, const char *body, double round, bool preview,
                   void *context, DeliveryHandler done) {
    if (@available(macOS 10.14, *)) {
        if (!delegate) {
            done(context, "Open the bundled Epizen app to use macOS notifications.");
            return;
        }
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = @(title);
        content.subtitle = @(subtitle);
        content.body = @(body);
        content.userInfo = @{@"preview": @(preview), @"round": @(round)};
        if (round > 0) {
            content.categoryIdentifier = @"break-ready";
        }
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:@"epizen-focus-timer" content:content trigger:nil];
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert completionHandler:^(BOOL granted, NSError *error) {
            if (!granted || error) {
                done(context, error ? error.localizedDescription.UTF8String : "Allow Epizen in System Settings → Notifications to see desktop banners.");
                return;
            }
            [center addNotificationRequest:request withCompletionHandler:^(NSError *failure) {
                done(context, failure.localizedDescription.UTF8String);
            }];
        }];
    } else {
        done(context, "Timer banners require macOS 10.14 or later.");
    }
}
