//! Dictation is independent of the assistant connection. Never fall back to another provider.
use serde::{Deserialize, Serialize};
use super::{Assistant, ConnectionStatus, workspace_only};

pub const VOICE_CLOUD_CONSENT_VERSION: u32 = 1;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum VoiceProvider { Local, Openai, Openrouter }

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VoiceCloudConsent {
    pub provider: VoiceProvider,
    pub version: u32,
    pub accepted_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VoiceSettings {
    pub provider: VoiceProvider,
    #[serde(default)]
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_consent: Option<VoiceCloudConsent>,
}

pub fn default_voice_settings() -> VoiceSettings {
    VoiceSettings {
        provider: VoiceProvider::Local,
        model: String::new(),
        cloud_consent: None,
    }
}

pub fn recipient_name(provider: VoiceProvider) -> &'static str {
    match provider {
        VoiceProvider::Local => "on-device macOS Speech Recognition",
        VoiceProvider::Openai => "OpenAI API (api.openai.com)",
        VoiceProvider::Openrouter => "OpenRouter (openrouter.ai) and the selected transcription provider",
    }
}

pub fn has_cloud_consent(voice: &VoiceSettings) -> bool {
    if voice.provider == VoiceProvider::Local {
        return true;
    }
    voice.cloud_consent.as_ref().is_some_and(|consent| {
        if consent.provider != voice.provider
            || consent.version != VOICE_CLOUD_CONSENT_VERSION
            || consent.accepted_at.trim().is_empty()
        {
            return false;
        }
        if voice.provider == VoiceProvider::Openrouter {
            let active_model = voice.model.trim();
            return !active_model.is_empty()
                && validate_model(active_model).is_ok()
                && consent.model.as_deref() == Some(active_model);
        }
        true
    })
}

pub fn require_cloud_consent(voice: &VoiceSettings) -> Result<(), String> {
    if has_cloud_consent(voice) {
        return Ok(());
    }
    if voice.provider == VoiceProvider::Openrouter && !voice.model.trim().is_empty() {
        return Err(format!(
            "Confirm first-use cloud audio consent before uploading recordings to OpenRouter (openrouter.ai) and the upstream provider for {}.",
            voice.model.trim()
        ));
    }
    Err(format!(
        "Confirm first-use cloud audio consent before uploading recordings to {}.",
        recipient_name(voice.provider)
    ))
}

pub fn key(assistant: &Assistant, provider: VoiceProvider) -> Result<Option<String>, String> {
    if provider == VoiceProvider::Local { return Ok(None); }
    if provider == VoiceProvider::Openai { return assistant.key(); }
    #[cfg(any(test, feature = "e2e"))]
    { Ok(assistant.voice_key.lock().unwrap_or_else(|p| p.into_inner()).clone()) }
    #[cfg(all(not(any(test, feature = "e2e")), target_os = "macos"))]
    {
        match security_framework::passwords::get_generic_password("dev.epizen.desktop.voice", "openrouter") {
            Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| "The voice key is unreadable. Set it again.".to_owned()),
            Err(error) if error.code() == -25300 => Ok(None),
            Err(_) => Err("Couldn’t access the voice key in macOS Keychain.".to_owned()),
        }
    }
    #[cfg(all(not(any(test, feature = "e2e")), not(target_os = "macos")))]
    { Err("Voice credentials require macOS Keychain.".to_owned()) }
}
fn set_key(assistant: &Assistant, provider: VoiceProvider, key: Option<String>) -> Result<(), String> {
    if provider == VoiceProvider::Local { return Err("On-device dictation does not use an API key.".to_owned()); }
    if provider == VoiceProvider::Openai { return assistant.set_key(key); }
    if let Some(value) = &key { super::validate_key(value)?; }
    #[cfg(any(test, feature = "e2e"))]
    { *assistant.voice_key.lock().unwrap_or_else(|p| p.into_inner()) = key; Ok(()) }
    #[cfg(all(not(any(test, feature = "e2e")), target_os = "macos"))]
    {
        let result = match key {
            Some(value) => security_framework::passwords::set_generic_password("dev.epizen.desktop.voice", "openrouter", value.as_bytes()),
            None => security_framework::passwords::delete_generic_password("dev.epizen.desktop.voice", "openrouter"),
        };
        match result {
            Ok(()) => Ok(()),
            Err(error) if error.code() == -25300 => Ok(()),
            Err(_) => Err("Couldn’t update the voice key in macOS Keychain.".to_owned()),
        }
    }
    #[cfg(all(not(any(test, feature = "e2e")), not(target_os = "macos")))]
    { Err("Voice credentials require macOS Keychain.".to_owned()) }
}
#[tauri::command]
pub async fn voice_connection(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, provider: VoiceProvider) -> Result<ConnectionStatus, String> {
    workspace_only(&window)?;
    Ok(ConnectionStatus { configured: provider == VoiceProvider::Local || key(&assistant, provider)?.is_some() })
}
#[tauri::command]
pub async fn voice_set_key(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, provider: VoiceProvider, key: Option<String>) -> Result<(), String> {
    workspace_only(&window)?;
    set_key(&assistant, provider, key.map(|key| key.trim().to_owned()))
}
pub fn validate_model(model: &str) -> Result<(), String> {
    if model.is_empty() || model.len() > 128 || !model.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"._-/:".contains(&byte)) {
        return Err("Enter a valid transcription model identifier.".to_owned());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn providers_keep_credentials_separate_and_local_speech_never_uses_a_key() {
        let assistant = Assistant::default();
        set_key(&assistant, VoiceProvider::Openai, Some("openai-test-key".into())).unwrap();
        set_key(&assistant, VoiceProvider::Openrouter, Some("router-test-key".into())).unwrap();
        assert_eq!(key(&assistant, VoiceProvider::Openai).unwrap().as_deref(), Some("openai-test-key"));
        assert_eq!(key(&assistant, VoiceProvider::Openrouter).unwrap().as_deref(), Some("router-test-key"));
        assert_eq!(key(&assistant, VoiceProvider::Local).unwrap(), None);
        set_key(&assistant, VoiceProvider::Openrouter, None).unwrap();
        assert!(key(&assistant, VoiceProvider::Openai).unwrap().is_some());
        assert!(set_key(&assistant, VoiceProvider::Openrouter, Some("bad\r\nkey".into())).is_err());
    }
    #[test]
    fn model_names_accept_provider_prefixes_but_cannot_inject_multipart_headers() {
        assert!(validate_model("microsoft/mai-transcribe-2").is_ok());
        for model in ["", "a\r\nb", "name\"", "name with spaces"] { assert!(validate_model(model).is_err()); }
    }
    #[test]
    fn cloud_consent_requires_matching_recipient_and_version_while_local_requires_none() {
        let local = default_voice_settings();
        assert_eq!(local.provider, VoiceProvider::Local);
        assert!(has_cloud_consent(&local));
        assert!(require_cloud_consent(&local).is_ok());

        let unconsented_openai = VoiceSettings { provider: VoiceProvider::Openai, model: "gpt-transcribe".into(), cloud_consent: None };
        let err = require_cloud_consent(&unconsented_openai).unwrap_err();
        assert!(err.contains("OpenAI API"));

        let wrong_recipient = VoiceSettings {
            provider: VoiceProvider::Openrouter,
            model: "openai/whisper-1".into(),
            cloud_consent: Some(VoiceCloudConsent {
                provider: VoiceProvider::Openai,
                version: VOICE_CLOUD_CONSENT_VERSION,
                accepted_at: "2026-12-29T12:00:00Z".into(),
                model: None,
            }),
        };
        let router_err = require_cloud_consent(&wrong_recipient).unwrap_err();
        assert!(router_err.contains("OpenRouter"));
        assert!(router_err.contains("openai/whisper-1"));

        // Unscoped OpenRouter consent (missing model) must be rejected.
        let unscoped_router = VoiceSettings {
            provider: VoiceProvider::Openrouter,
            model: "openai/whisper-1".into(),
            cloud_consent: Some(VoiceCloudConsent {
                provider: VoiceProvider::Openrouter,
                version: VOICE_CLOUD_CONSENT_VERSION,
                accepted_at: "2026-12-29T12:00:00Z".into(),
                model: None,
            }),
        };
        assert!(require_cloud_consent(&unscoped_router).is_err());

        // Stale OpenRouter consent bound to a different model/upstream must be rejected.
        let switched_model = VoiceSettings {
            provider: VoiceProvider::Openrouter,
            model: "microsoft/mai-transcribe-2".into(),
            cloud_consent: Some(VoiceCloudConsent {
                provider: VoiceProvider::Openrouter,
                version: VOICE_CLOUD_CONSENT_VERSION,
                accepted_at: "2026-12-29T12:00:00Z".into(),
                model: Some("openai/whisper-1".into()),
            }),
        };
        let switched_err = require_cloud_consent(&switched_model).unwrap_err();
        assert!(switched_err.contains("microsoft/mai-transcribe-2"));

        // Matching OpenRouter model consent is accepted.
        let valid_router = VoiceSettings {
            provider: VoiceProvider::Openrouter,
            model: "openai/whisper-1".into(),
            cloud_consent: Some(VoiceCloudConsent {
                provider: VoiceProvider::Openrouter,
                version: VOICE_CLOUD_CONSENT_VERSION,
                accepted_at: "2026-12-29T12:00:00Z".into(),
                model: Some("openai/whisper-1".into()),
            }),
        };
        assert!(require_cloud_consent(&valid_router).is_ok());
    }
}
