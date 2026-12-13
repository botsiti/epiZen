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
    if (@available(macOS 11.0, *)) {
        completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList);
    } else {
        completion(UNNotificationPresentationOptionAlert);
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

// Read-only diagnostics for a hidden launch. Never request authorization or send an alert.
void epizen_notification_status(void) {
    if (@available(macOS 10.14, *)) {
        if (![NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"]) return;
        [UNUserNotificationCenter.currentNotificationCenter getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            const char *access = settings.authorizationStatus == UNAuthorizationStatusDenied ? "denied" :
                settings.authorizationStatus == UNAuthorizationStatusNotDetermined ? "not requested" :
                settings.authorizationStatus == UNAuthorizationStatusAuthorized ? "authorized" : "limited";
            fprintf(stderr, "Epizen notification settings: %s, Notification Center %s, banners %s.\n",
                    access, settings.notificationCenterSetting == UNNotificationSettingEnabled ? "on" : "off",
                    settings.alertSetting == UNNotificationSettingEnabled && settings.alertStyle != UNAlertStyleNone ? "on" : "off");
        }];
    }
}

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

static const char *allowNotifications = "Turn on Allow notifications for Epizen in System Settings → Notifications.";

API_AVAILABLE(macos(10.14))
static const char *deliveryError(NSError *error) {
    if ([error.domain isEqualToString:UNErrorDomain] && error.code == UNErrorCodeNotificationsNotAllowed) {
        return allowNotifications;
    }
    return error.localizedDescription.UTF8String;
}

// A nil request checks access at the start of a round without posting anything.
// A partially enabled channel must not prevent delivery to the other one.
API_AVAILABLE(macos(10.14))
static void authorize(UNUserNotificationCenter *center, UNNotificationRequest *request,
                      void *context, DeliveryHandler done) {
    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert completionHandler:^(BOOL granted, NSError *error) {
        if (!granted || error) {
            done(context, error ? deliveryError(error) : allowNotifications);
            return;
        }
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            if (settings.authorizationStatus == UNAuthorizationStatusDenied) {
                done(context, allowNotifications);
                return;
            }
            const char *warning = NULL;
            if (settings.notificationCenterSetting == UNNotificationSettingDisabled) {
                warning = "Enable Notification Center for Epizen in System Settings → Notifications.";
            } else if (settings.alertSetting == UNNotificationSettingDisabled || settings.alertStyle == UNAlertStyleNone) {
                warning = "Enable banners for Epizen in System Settings → Notifications.";
            }
            if (!request) {
                done(context, warning);
                return;
            }
            [center addNotificationRequest:request withCompletionHandler:^(NSError *failure) {
                done(context, failure ? deliveryError(failure) : warning);
            }];
        }];
    }];
}

void epizen_prepare_notifications(void *context, DeliveryHandler done) {
    if (@available(macOS 10.14, *)) {
        if (delegate) {
            authorize(UNUserNotificationCenter.currentNotificationCenter, nil, context, done);
            return;
        }
    }
    done(context, "Open the bundled Epizen app on macOS 10.14 or later to use notifications.");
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
        content.userInfo = @{@"round": @(round)};
        if (round > 0) {
            content.categoryIdentifier = @"break-ready";
        }
        // Each completion stays in Notification Center when the next break ends.
        NSString *identifier = preview ? @"epizen-timer-preview" : NSUUID.UUID.UUIDString;
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
        authorize(UNUserNotificationCenter.currentNotificationCenter, request, context, done);
    } else {
        done(context, "Timer banners require macOS 10.14 or later.");
    }
}
