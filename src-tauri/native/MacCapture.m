#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <Foundation/Foundation.h>

typedef void (*HotkeyCallback)(void);
typedef int32_t (*ServiceCallback)(const char *json_payload, char *err_buf, size_t err_cap);
typedef void (*UrlCallback)(const char *url_utf8);

static EventHotKeyRef gHotKeyRef = NULL;
static EventHandlerRef gHotKeyHandlerRef = NULL;
static HotkeyCallback gHotkeyCallback = NULL;
static ServiceCallback gServiceCallback = NULL;
static UrlCallback gUrlCallback = NULL;
static NSRunningApplication *gPreviousApp = nil;

static OSStatus epizenHotKeyHandler(EventHandlerCallRef nextHandler, EventRef event, void *userData) {
    (void)nextHandler;
    (void)event;
    (void)userData;
    HotkeyCallback cb = gHotkeyCallback;
    if (cb != NULL) {
        dispatch_async(dispatch_get_main_queue(), ^{
            cb();
        });
    }
    return noErr;
}

int32_t epizen_register_global_hotkey(uint32_t keycode, uint32_t carbon_mods, HotkeyCallback cb) {
    gHotkeyCallback = cb;
    if (gHotKeyRef != NULL) {
        UnregisterEventHotKey(gHotKeyRef);
        gHotKeyRef = NULL;
    }
    if (gHotKeyHandlerRef == NULL) {
        EventTypeSpec spec;
        spec.eventClass = kEventClassKeyboard;
        spec.eventKind = kEventHotKeyPressed;
        OSStatus status = InstallApplicationEventHandler(&epizenHotKeyHandler, 1, &spec, NULL, &gHotKeyHandlerRef);
        if (status != noErr) {
            return (int32_t)status;
        }
    }
    EventHotKeyID hotKeyID;
    hotKeyID.signature = 'EPZN';
    hotKeyID.id = 1;
    OSStatus status = RegisterEventHotKey(keycode, carbon_mods, hotKeyID, GetApplicationEventTarget(), 0, &gHotKeyRef);
    return (int32_t)status;
}

void epizen_unregister_global_hotkey(void) {
    if (gHotKeyRef != NULL) {
        UnregisterEventHotKey(gHotKeyRef);
        gHotKeyRef = NULL;
    }
    gHotkeyCallback = NULL;
}

int32_t epizen_app_is_active(void) {
    if ([NSThread isMainThread]) {
        return NSApp != nil && [NSApp isActive] ? 1 : 0;
    }
    __block int32_t active = 0;
    dispatch_sync(dispatch_get_main_queue(), ^{
        active = NSApp != nil && [NSApp isActive] ? 1 : 0;
    });
    return active;
}

void epizen_capture_previous_app(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
        NSRunningApplication *selfApp = NSRunningApplication.currentApplication;
        if (front != nil && front.processIdentifier != selfApp.processIdentifier) {
            gPreviousApp = front;
        }
    });
}

void epizen_restore_previous_app(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSRunningApplication *prev = gPreviousApp;
        gPreviousApp = nil;
        if (prev != nil && !prev.terminated) {
            [prev activateWithOptions:0];
        }
    });
}

@interface EpizenServicesProvider : NSObject
@end

@implementation EpizenServicesProvider

- (void)saveToEpizen:(NSPasteboard *)pboard userData:(NSString *)userData error:(NSString **)error {
    (void)userData;
    ServiceCallback cb = gServiceCallback;
    if (cb == NULL) {
        if (error != NULL) {
            *error = @"Epizen is not ready to receive Services yet.";
        }
        return;
    }

    NSMutableArray<NSString *> *filePaths = [NSMutableArray array];
    NSMutableSet<NSString *> *seenPaths = [NSMutableSet set];
    NSString *webUrl = nil;
    NSMutableArray<NSString *> *texts = [NSMutableArray array];

    // Legacy Finder file list support
    id legacyFiles = [pboard propertyListForType:NSPasteboardTypeFileURL];
    if ([legacyFiles isKindOfClass:[NSString class]]) {
        NSURL *u = [NSURL URLWithString:(NSString *)legacyFiles];
        if (u.isFileURL && u.path.length > 0 && ![seenPaths containsObject:u.path]) {
            [seenPaths addObject:u.path];
            [filePaths addObject:u.path];
        }
    }

    for (NSPasteboardItem *item in pboard.pasteboardItems) {
        NSString *fileUrlStr = [item stringForType:NSPasteboardTypeFileURL];
        if (fileUrlStr.length > 0) {
            NSURL *u = [NSURL URLWithString:fileUrlStr];
            if (u.isFileURL && u.path.length > 0) {
                if (![seenPaths containsObject:u.path]) {
                    [seenPaths addObject:u.path];
                    [filePaths addObject:u.path];
                }
                continue;
            }
        }
        NSString *urlStr = [item stringForType:NSPasteboardTypeURL];
        if (urlStr.length > 0 && webUrl == nil) {
            NSURL *u = [NSURL URLWithString:urlStr];
            if ([u.scheme.lowercaseString isEqualToString:@"http"] || [u.scheme.lowercaseString isEqualToString:@"https"]) {
                webUrl = urlStr;
            }
        }
        NSString *plain = [item stringForType:NSPasteboardTypeString];
        if (plain.length > 0) {
            NSString *trimmed = [plain stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            if (trimmed.length > 0) {
                if (webUrl == nil && ([trimmed hasPrefix:@"http://"] || [trimmed hasPrefix:@"https://"])) {
                    NSURL *u = [NSURL URLWithString:trimmed];
                    if (u != nil && u.host.length > 0) {
                        webUrl = trimmed;
                        continue;
                    }
                }
                [texts addObject:trimmed];
            }
        }
    }

    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    payload[@"files"] = filePaths;
    if (webUrl != nil) {
        payload[@"url"] = webUrl;
    }
    if (texts.count > 0) {
        payload[@"text"] = [texts componentsJoinedByString:@"\n\n"];
    }

    NSError *jsonError = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:&jsonError];
    if (data == nil || jsonError != nil) {
        if (error != NULL) {
            *error = @"Epizen could not read the shared selection.";
        }
        return;
    }
    NSString *jsonString = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    char errBuf[512];
    errBuf[0] = '\0';
    int32_t ok = cb(jsonString.UTF8String, errBuf, sizeof(errBuf));
    if (ok != 0 && error != NULL) {
        *error = errBuf[0] != '\0'
            ? [NSString stringWithUTF8String:errBuf]
            : @"Epizen could not stage the shared items.";
    }
}

@end

static EpizenServicesProvider *gServicesProvider = nil;

void epizen_install_services(ServiceCallback cb) {
    gServiceCallback = cb;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (gServicesProvider == nil) {
            gServicesProvider = [EpizenServicesProvider new];
        }
        [NSApp setServicesProvider:gServicesProvider];
        if ([NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"]) {
            NSUpdateDynamicServices();
        }
    });
}

@interface EpizenUrlEventHandler : NSObject
@end

@implementation EpizenUrlEventHandler

- (void)handleGetURLEvent:(NSAppleEventDescriptor *)event withReplyEvent:(NSAppleEventDescriptor *)replyEvent {
    (void)replyEvent;
    NSString *urlString = [[event paramDescriptorForKeyword:keyDirectObject] stringValue];
    UrlCallback cb = gUrlCallback;
    if (urlString.length > 0 && cb != NULL) {
        cb(urlString.UTF8String);
    }
}

@end

static EpizenUrlEventHandler *gUrlHandler = nil;

void epizen_install_url_handler(UrlCallback cb) {
    gUrlCallback = cb;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (gUrlHandler == nil) {
            gUrlHandler = [EpizenUrlEventHandler new];
        }
        [[NSAppleEventManager sharedAppleEventManager]
            setEventHandler:gUrlHandler
                andSelector:@selector(handleGetURLEvent:withReplyEvent:)
              forEventClass:kInternetEventClass
                 andEventID:kAEGetURL];
    });
}

int32_t epizen_read_clipboard_utf8(uint8_t *out_buf, size_t out_cap, size_t *out_len) {
    if (out_buf == NULL || out_cap == 0 || out_len == NULL) {
        return -1;
    }
    *out_len = 0;
    __block NSString *text = nil;
    if ([NSThread isMainThread]) {
        text = [[NSPasteboard generalPasteboard] stringForType:NSPasteboardTypeString];
    } else {
        dispatch_sync(dispatch_get_main_queue(), ^{
            text = [[NSPasteboard generalPasteboard] stringForType:NSPasteboardTypeString];
        });
    }
    if (text == nil || text.length == 0) {
        return 0;
    }
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    if (data == nil) {
        return -1;
    }
    if (data.length > out_cap) {
        return -2;
    }
    memcpy(out_buf, data.bytes, data.length);
    *out_len = data.length;
    return 1;
}
