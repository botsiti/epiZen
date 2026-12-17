//! Local banners belong to the signed Epizen application bundle.
use serde::Serialize;
use std::sync::Mutex;

#[derive(Serialize)]
pub struct BreakResponse {
    action: String,
    round: f64,
}

// Notification Center can launch Epizen before its timer webview is listening.
static PENDING: Mutex<Option<BreakResponse>> = Mutex::new(None);

#[tauri::command]
pub fn take_break_response() -> Option<BreakResponse> {
    PENDING.lock().ok()?.take()
}

#[cfg(all(target_os = "macos", not(feature = "e2e")))]
mod native {
    use std::{
        ffi::{CStr, CString, c_char, c_void},
        sync::OnceLock,
    };
    use tauri::{AppHandle, Emitter};
    use tokio::sync::oneshot;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    type Delivery = oneshot::Sender<Result<(), String>>;
    unsafe extern "C" {
        fn epizen_notification_status();
        fn epizen_install_notifications(handle: extern "C" fn(*const c_char, f64));
        fn epizen_prepare_notifications(
            context: *mut c_void,
            done: extern "C" fn(*mut c_void, *const c_char),
        );
        fn epizen_notify(
            title: *const c_char,
            subtitle: *const c_char,
            body: *const c_char,
            round: f64,
            preview: bool,
            context: *mut c_void,
            done: extern "C" fn(*mut c_void, *const c_char),
        );
    }

    pub fn install(app: &AppHandle, background: bool) {
        if background {
            // Reads the bundled app's own authorization without installing a delegate.
            unsafe { epizen_notification_status() };
            return;
        }
        if APP.set(app.clone()).is_ok() {
            unsafe { epizen_install_notifications(action) };
        }
    }

    extern "C" fn action(value: *const c_char, round: f64) {
        let Some(app) = APP.get() else { return };
        // The delegate owns this UTF-8 action identifier until the callback returns.
        let identifier = unsafe { CStr::from_ptr(value) }.to_string_lossy();
        match identifier.as_ref() {
            "open" => {
                tauri::async_runtime::spawn(crate::tray::tray_open_main(
                    app.clone(),
                    Some(crate::tray::TrayDestination::Calendar),
                    None,
                ));
            }
            "start-break" | "skip-break" => {
                if let Ok(mut pending) = super::PENDING.lock() {
                    *pending = Some(super::BreakResponse {
                        action: identifier.into_owned(),
                        round,
                    });
                }
                let _ = app.emit_to(crate::tray::MAIN, "epizen://break-response", ());
            }
            _ => {}
        }
    }

    extern "C" fn delivered(context: *mut c_void, message: *const c_char) {
        // Each native request calls this exactly once and owns the sender until then.
        let sender = unsafe { Box::from_raw(context.cast::<Delivery>()) };
        let result = if message.is_null() {
            Ok(())
        } else {
            Err(unsafe { CStr::from_ptr(message) }
                .to_string_lossy()
                .into_owned())
        };
        let _ = sender.send(result);
    }

    pub async fn prepare() -> Result<(), String> {
        let (sender, receiver) = oneshot::channel();
        // As with post, the completion handler takes ownership of the sender.
        unsafe { epizen_prepare_notifications(Box::into_raw(Box::new(sender)).cast(), delivered) };
        receiver
            .await
            .map_err(|_| "Notification permission check interrupted".to_string())?
    }

    pub async fn post(
        title: String,
        subtitle: String,
        body: String,
        round: Option<f64>,
        preview: bool,
    ) -> Result<(), String> {
        let strings = [title, subtitle, body]
            .map(|s| CString::new(s.replace('\0', " ")).expect("NULs removed"));
        let (sender, receiver) = oneshot::channel();
        // Native code copies all three strings before returning.
        unsafe {
            epizen_notify(
                strings[0].as_ptr(),
                strings[1].as_ptr(),
                strings[2].as_ptr(),
                round.unwrap_or_default(),
                preview,
                Box::into_raw(Box::new(sender)).cast(),
                delivered,
            )
        };
        receiver
            .await
            .map_err(|_| "Notification delivery interrupted".to_string())?
    }
}

#[cfg(all(target_os = "macos", not(feature = "e2e")))]
pub use native::install;

#[cfg(not(all(target_os = "macos", not(feature = "e2e"))))]
pub fn install(_: &tauri::AppHandle, _: bool) {}

#[tauri::command]
pub async fn timer_notify(
    title: String,
    subtitle: String,
    body: String,
    round: Option<f64>,
    preview: bool,
) -> Result<(), String> {
    #[cfg(all(target_os = "macos", not(feature = "e2e")))]
    return native::post(title, subtitle, body, round, preview).await;

    #[cfg(not(all(target_os = "macos", not(feature = "e2e"))))]
    {
        let _ = (title, subtitle, body, round, preview);
        Ok(())
    }
}

#[tauri::command]
pub async fn prepare_timer_notifications() -> Result<(), String> {
    #[cfg(all(target_os = "macos", not(feature = "e2e")))]
    return native::prepare().await;

    #[cfg(not(all(target_os = "macos", not(feature = "e2e"))))]
    Ok(())
}

#[tauri::command]
pub async fn open_notification_settings() -> Result<(), String> {
    crate::run_blocking_result(|| {
        #[cfg(all(target_os = "macos", not(feature = "e2e")))]
        {
            let status = std::process::Command::new("/usr/bin/open")
                .arg("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=dev.epizen.desktop")
                .status()
                .map_err(|err| err.to_string())?;
            if !status.success() {
                return Err("Open System Settings → Notifications → Epizen.".into());
            }
        }
        Ok(())
    })
    .await
}

#[cfg(all(test, target_os = "macos", not(feature = "e2e")))]
mod tests {
    #[test]
    fn unbundled_permission_and_delivery_fail_locally_without_touching_system_notifications() {
        tauri::async_runtime::block_on(async {
            let check = super::prepare_timer_notifications().await.unwrap_err();
            assert!(check.contains("bundled Epizen"));
            let post = super::timer_notify(
                "Focus complete".into(),
                "Break ready".into(),
                "Demo".into(),
                Some(123.0),
                false,
            )
            .await
            .unwrap_err();
            assert!(post.contains("bundled Epizen"));
        });
    }
}
