//! The AI connection. Keys live in macOS Keychain; tests use an isolated in-memory credential.
//! API network bytes pass through net.rs; the Codex adapter owns its CLI lifecycle.
//! Model replies cannot directly execute Epizen native commands.
// Test builds use deterministic providers and must never discover real CLI credentials.
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
pub(crate) mod codex;
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
mod process;
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
mod speech;
pub mod voice;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::State;
use crate::net::Net;
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;

fn workspace_label_allowed(label: &str) -> Result<(), String> {
    if label == "main" { Ok(()) } else { Err("This action requires the main workspace.".to_owned()) }
}

fn workspace_only(window: &tauri::WebviewWindow) -> Result<(), String> {
    workspace_label_allowed(window.label())
}

pub(crate) fn is_valid_model_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b))
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantModelEntry {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantModelsCatalog {
    pub provider: &'static str,
    pub source: &'static str,
    pub models: Vec<AssistantModelEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_age_seconds: Option<u64>,
    pub stale: bool,
}

pub(crate) fn curated_models(provider: Provider) -> AssistantModelsCatalog {
    let entries = ["gpt-6.1-sol", "gpt-6.2-sol", "gpt-6.3-astra"]
        .into_iter()
        .map(|slug| AssistantModelEntry { id: slug.to_owned(), label: slug.to_owned() })
        .collect();
    AssistantModelsCatalog {
        provider: match provider {
            Provider::Codex => "codex",
            Provider::Openai => "openai",
        },
        source: "curated",
        models: entries,
        cache_age_seconds: None,
        stale: false,
    }
}

#[cfg(any(test, feature = "e2e"))]
fn fixture_models(provider: Provider) -> AssistantModelsCatalog {
    let mut catalog = curated_models(provider);
    catalog.source = "fixture";
    catalog
}

#[derive(Default)]
pub struct Assistant {
    writes: std::sync::Mutex<()>,
    requests: Mutex<Requests>,
    #[cfg(any(test, feature = "e2e"))]
    key: std::sync::Mutex<Option<String>>,
    #[cfg(any(test, feature = "e2e"))]
    voice_key: std::sync::Mutex<Option<String>>,
}
#[derive(Default)]
struct Requests { active: HashMap<String, Arc<Notify>>, cancelled: VecDeque<String> }
struct RequestGuard<'a> { assistant: &'a Assistant, id: String, cancel: Arc<Notify> }
impl Drop for RequestGuard<'_> {
    fn drop(&mut self) { self.assistant.requests.lock().unwrap_or_else(|p| p.into_inner()).active.remove(&self.id); }
}
#[tauri::command]
pub async fn assistant_read_note(window: tauri::WebviewWindow, state: crate::Shared<'_>, root: String, path: String) -> Result<String, String> {
    workspace_only(&window)?;
    let state = Arc::clone(&*state);
    crate::run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|p| p.into_inner());
        let vault = guard.vault()?;
        if vault.root() != root { return Err("The vault changed.".to_owned()); }
        vault.read_note(&path).map_err(|error| error.to_string())
    })
    .await
}
#[tauri::command]
pub async fn assistant_apply_note(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, state: crate::Shared<'_>, settings: crate::SharedSettings<'_>, action: crate::assistant_writes::NoteAction) -> Result<String, String> {
    workspace_only(&window)?;
    let assistant = Arc::clone(&*assistant);
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    crate::run_blocking_result(move || {
        let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
        let guard = state.read().unwrap_or_else(|p| p.into_inner());
        crate::assistant_writes::apply_note(guard.vault()?, &settings, &action)
    })
    .await
}
#[tauri::command]
pub async fn assistant_prepare_cover(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, state: crate::Shared<'_>, settings: crate::SharedSettings<'_>, net: State<'_, Net>, action: crate::assistant_writes::CoverAction) -> Result<String, String> {
    workspace_only(&window)?;
    let existing = {
        let assistant = Arc::clone(&*assistant);
        let state = Arc::clone(&*state);
        let settings = Arc::clone(&*settings);
        let action_check = action.clone();
        crate::run_blocking_result(move || {
            let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
            let guard = state.read().unwrap_or_else(|p| p.into_inner());
            crate::assistant_writes::cover_status(guard.vault()?, &settings, &action_check)
        })
        .await?
    };
    if let Some(path) = existing { return Ok(path); }
    let bytes = net.image(&action.url).await.map_err(|error| format!("The cover could not be downloaded: {error}. Retry this save when the catalogue is available; no note was created."))?;
    let assistant = Arc::clone(&*assistant);
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    crate::run_blocking_result(move || {
        let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
        let guard = state.read().unwrap_or_else(|p| p.into_inner());
        crate::assistant_writes::apply_cover(guard.vault()?, &settings, &action, &bytes)
    })
    .await
}
#[tauri::command]
pub async fn assistant_apply_calendar(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, state: crate::Shared<'_>, settings: crate::SharedSettings<'_>, calendars: State<'_, Arc<crate::CalendarWorkspace>>, action: crate::assistant_writes::CalendarAction) -> Result<String, String> {
    workspace_only(&window)?;
    let assistant = Arc::clone(&*assistant);
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    let calendars = Arc::clone(&*calendars);
    crate::run_blocking_result(move || {
        let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
        let guard = state.read().unwrap_or_else(|p| p.into_inner());
        if guard.vault()?.root() != action.root { return Err("The vault changed. This event was not created.".to_owned()); }
        crate::assistant_writes::apply_calendar(calendars.as_ref(), &settings, &action)
    })
    .await
}
#[derive(Serialize)]
pub struct ConnectionStatus { configured: bool }

impl Assistant {
    fn begin(&self, id: String) -> Result<RequestGuard<'_>, String> {
        if id.is_empty() || id.len() > 100 { return Err("Invalid assistant request identifier.".to_owned()); }
        let mut requests = self.requests.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(index) = requests.cancelled.iter().position(|item| item == &id) { requests.cancelled.remove(index); return Err("The assistant request was cancelled.".to_owned()); }
        if requests.active.contains_key(&id) || requests.active.len() >= 4 { return Err("An assistant request is already running.".to_owned()); }
        let cancel = Arc::new(Notify::new()); requests.active.insert(id.clone(), cancel.clone());
        Ok(RequestGuard { assistant: self, id, cancel })
    }
    fn cancel(&self, id: String) {
        if id.is_empty() || id.len() > 100 { return; }
        let mut requests = self.requests.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(cancel) = requests.active.get(&id) { cancel.notify_one(); }
        else { if requests.cancelled.len() == 128 { requests.cancelled.pop_front(); } requests.cancelled.push_back(id); }
    }
    fn key(&self) -> Result<Option<String>, String> {
        #[cfg(any(test, feature = "e2e"))]
        { Ok(self.key.lock().unwrap_or_else(|p| p.into_inner()).clone()) }
        #[cfg(all(not(any(test, feature = "e2e")), target_os = "macos"))]
        {
            match security_framework::passwords::get_generic_password("dev.epizen.desktop.assistant", "openai") {
                Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| "The stored AI credential is unreadable. Set it again.".to_owned()),
                Err(error) if error.code() == -25300 => Ok(None),
                Err(_) => Err("Couldn’t access the AI key in macOS Keychain. Unlock your keychain and try again.".to_owned()),
            }
        }
        #[cfg(all(not(any(test, feature = "e2e")), not(target_os = "macos")))]
        { Err("Language review requires macOS Keychain.".to_owned()) }
    }
    fn set_key(&self, key: Option<String>) -> Result<(), String> {
        if let Some(ref value) = key { validate_key(value)?; }
        #[cfg(any(test, feature = "e2e"))]
        { *self.key.lock().unwrap_or_else(|p| p.into_inner()) = key; Ok(()) }
        #[cfg(all(not(any(test, feature = "e2e")), target_os = "macos"))]
        {
            let result = match key {
                Some(value) => security_framework::passwords::set_generic_password("dev.epizen.desktop.assistant", "openai", value.as_bytes()),
                None => security_framework::passwords::delete_generic_password("dev.epizen.desktop.assistant", "openai"),
            };
            match result {
                Ok(()) => Ok(()),
                Err(error) if error.code() == -25300 => Ok(()),
                Err(_) => Err("Couldn’t update the AI key in macOS Keychain.".to_owned()),
            }
        }
        #[cfg(all(not(any(test, feature = "e2e")), not(target_os = "macos")))]
        { Err("Language review requires macOS Keychain.".to_owned()) }
    }
    fn required_key(&self) -> Result<String, String> { self.key()?.ok_or_else(|| "Connect your AI account in Language settings first.".to_owned()) }
}
#[tauri::command]
pub fn assistant_cancel(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, request_id: String) -> Result<(), String> {
    workspace_only(&window)?;
    assistant.cancel(request_id);
    Ok(())
}

fn validate_key(value: &str) -> Result<(), String> {
    if !(12..=1024).contains(&value.len()) || !value.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err("Enter a valid API key without spaces or line breaks.".to_owned());
    }
    Ok(())
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Provider { #[default] Openai, Codex }

#[tauri::command]
pub async fn assistant_connection(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, provider: Option<Provider>) -> Result<ConnectionStatus, String> {
    workspace_only(&window)?;
    if provider.unwrap_or_default() == Provider::Codex {
        #[cfg(any(test, feature = "e2e"))]
        return Ok(ConnectionStatus { configured: true });
        #[cfg(not(any(test, feature = "e2e")))]
        return Ok(ConnectionStatus { configured: codex::status().await? });
    }
    Ok(ConnectionStatus { configured: assistant.key()?.is_some() })
}
#[tauri::command]
pub async fn assistant_models(window: tauri::WebviewWindow, provider: Option<Provider>) -> Result<AssistantModelsCatalog, String> {
    workspace_only(&window)?;
    let provider = provider.unwrap_or_default();
    #[cfg(any(test, feature = "e2e"))]
    {
        Ok(fixture_models(provider))
    }
    #[cfg(not(any(test, feature = "e2e")))]
    {
        if provider == Provider::Codex {
            crate::run_blocking_result(move || Ok(codex::cached_models())).await
        } else {
            Ok(curated_models(Provider::Openai))
        }
    }
}

#[tauri::command]
pub async fn assistant_set_key(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, key: Option<String>) -> Result<ConnectionStatus, String> {
    workspace_only(&window)?;
    assistant.set_key(key.map(|value| value.trim().to_owned()))?;
    Ok(ConnectionStatus { configured: assistant.key()?.is_some() })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentRequest {
    #[serde(default)]
    provider: Provider,
    model: String,
    #[serde(default = "default_effort")]
    effort: String,
    instructions: String,
    input: Vec<Value>,
    tools: Vec<Value>,
}
fn default_effort() -> String { "default".into() }
impl AgentRequest {
    fn body(&self) -> Result<Vec<u8>, String> {
        if self.tools.len() != 1 || self.tools[0]["type"] != "function" ||
            !matches!(self.tools[0]["name"].as_str(), Some("report_language_evaluation" | "propose_language_curriculum" | "propose_study_note_card" | "propose_note_synthesis")) {
            return Err("Only structured Language requests are supported.".into());
        }
        if !matches!(self.effort.as_str(), "default" | "low" | "medium" | "high" | "xhigh") { return Err("Choose a supported reasoning effort.".into()); }
        if !is_valid_model_id(&self.model) {
            return Err("Choose a valid model identifier.".to_owned());
        }
        if self.instructions.len() > 100_000 || self.input.is_empty() || self.input.len() > 400 {
            return Err("The Language request is too large.".to_owned());
        }
        let mut body = json!({
            "model": self.model, "instructions": self.instructions, "input": self.input,
            "tools": self.tools, "store": false, "parallel_tool_calls": false, "max_output_tokens": 5000,
            "tool_choice": {"type":"function","name":self.tools[0]["name"]},
        });
        if self.effort != "default" { body["reasoning"] = json!({"effort": self.effort}); }
        let bytes = serde_json::to_vec(&body).map_err(|_| "Couldn’t prepare this Language request.".to_owned())?;
        if bytes.len() > 1_000_000 { return Err("The Language request is too large.".to_owned()); }
        Ok(bytes)
    }
}
#[tauri::command]
pub async fn assistant_respond(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, net: State<'_, Net>, settings: crate::SharedSettings<'_>, request: AgentRequest, request_id: String) -> Result<Value, String> {
    workspace_only(&window)?;
    let pending = assistant.begin(request_id.clone())?;
    let body = request.body()?;
    if request.provider == Provider::Codex {
        #[cfg(any(test, feature = "e2e"))]
        { let _ = settings; return fixtures::respond(&request); }
        #[cfg(not(any(test, feature = "e2e")))]
        return codex::respond(&request, &request_id, &pending.cancel, &settings.assistant_runtime_dir()).await;
    }
    let key = assistant.required_key()?;
    #[cfg(feature = "e2e")]
    if !key.is_empty() { return fixtures::respond(&request); }
    let bytes = net.assistant_post("responses", &key, "application/json", body, &pending.cancel).await?;
    serde_json::from_slice(&bytes).map_err(|_| "The AI service returned unreadable data.".to_owned())
}

fn validate_audio_input(audio: &[u8], mime: &str, model: &str) -> Result<(&'static str, &'static str), String> {
    voice::validate_model(model)?;
    if audio.is_empty() || audio.len() > 20 * 1024 * 1024 { return Err("Record up to 20 MB of audio at a time.".to_owned()); }
    match mime.split(';').next().unwrap_or("") {
        "audio/mp4" | "video/mp4" => Ok(("audio/mp4", "m4a")),
        "audio/webm" | "video/webm" => Ok(("audio/webm", "webm")),
        "audio/wav" | "audio/x-wav" => Ok(("audio/wav", "wav")),
        "audio/ogg" => Ok(("audio/ogg", "ogg")),
        _ => Err("This microphone recording format is unsupported.".to_owned()),
    }
}

fn audio_body(audio: &[u8], mime: &str, model: &str) -> Result<(String, Vec<u8>), String> {
    let (mime, extension) = validate_audio_input(audio, mime, model)?;
    let mut boundary = "epizen-audio-boundary".to_owned();
    while audio.windows(boundary.len()).any(|part| part == boundary.as_bytes()) { boundary.push('x'); }
    let mut body = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{model}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"recording.{extension}\"\r\nContent-Type: {mime}\r\n\r\n").into_bytes();
    body.extend_from_slice(audio);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    Ok((format!("multipart/form-data; boundary={boundary}"), body))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AudioMeta {
    request_id: String,
    mime: String,
    provider: Option<Provider>,
    voice: Option<voice::VoiceSettings>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum TranscriptionRoute {
    Local,
    Cloud {
        provider: voice::VoiceProvider,
        endpoint: &'static str,
        model: String,
    },
}

/// Resolves the transcription route strictly: missing voice settings ALWAYS fall back to
/// `VoiceProvider::Local` (even for OpenAI API review accounts), and cloud upload routes require
/// explicit recipient-matched first-use consent before reading any key or building a request.
pub(crate) fn resolve_transcription_route(
    voice: Option<voice::VoiceSettings>,
    _provider: Option<Provider>,
) -> Result<TranscriptionRoute, String> {
    let voice = voice.unwrap_or_else(voice::default_voice_settings);
    if voice.provider == voice::VoiceProvider::Local {
        return Ok(TranscriptionRoute::Local);
    }
    voice::require_cloud_consent(&voice)?;
    voice::validate_model(&voice.model)?;
    let endpoint = if voice.provider == voice::VoiceProvider::Openrouter {
        "openrouter/transcriptions"
    } else {
        "audio/transcriptions"
    };
    Ok(TranscriptionRoute::Cloud {
        provider: voice.provider,
        endpoint,
        model: voice.model,
    })
}

#[tauri::command]
pub async fn assistant_transcribe(window: tauri::WebviewWindow, assistant: crate::SharedAssistant<'_>, net: State<'_, Net>, settings: crate::SharedSettings<'_>, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    workspace_only(&window)?;
    let (meta, audio_slice): (AudioMeta, &[u8]) = crate::extract_raw_ipc(&request)?;
    let AudioMeta { request_id, mime, provider, voice } = meta;
    let route = resolve_transcription_route(voice, provider)?;
    let pending = assistant.begin(request_id)?;
    let model = match &route {
        TranscriptionRoute::Local => "local",
        TranscriptionRoute::Cloud { model, .. } => model.as_str(),
    };
    validate_audio_input(audio_slice, &mime, model)?;
    #[cfg(any(test, feature = "e2e"))]
    if audio_slice.starts_with(b"EPIZEN_LANGUAGE_VOICE_FIXTURE") {
        return Ok("Remote work helps creative teams focus deeply, although teams sometimes do a mistake when they replace every discussion with short messages.".to_owned());
    }
    match route {
        TranscriptionRoute::Local => {
            #[cfg(any(test, feature = "e2e"))]
            if std::env::var("EPIZEN_LOCAL_SPEECH_CHECK").as_deref() != Ok("1") {
                return Err("No local speech fixture was provided.".to_owned());
            }
            // Local on-device speech skips multipart framing completely (zero wasted 20 MB copy).
            speech::transcribe(audio_slice.to_vec(), mime, &pending.cancel, &settings.assistant_runtime_dir()).await
        }
        TranscriptionRoute::Cloud { provider, endpoint, model } => {
            let (content_type, body) = audio_body(audio_slice, &mime, &model)?;
            let key = voice::key(&assistant, provider)?.ok_or("Connect the selected voice provider in Language settings first.")?;
            let bytes = net.assistant_post(endpoint, &key, &content_type, body, &pending.cancel).await?;
            let value: Value = serde_json::from_slice(&bytes).map_err(|_| "The transcription was unreadable.".to_owned())?;
            value["text"].as_str().map(str::to_owned).ok_or_else(|| "No speech was recognized in this recording.".to_owned())
        }
    }
}

/// Deterministic provider for disposable native journeys. Never compiled into a production app.
#[cfg(any(test, feature = "e2e"))]
mod fixtures {
    use super::*;
    fn find_ascii_ci<'a>(haystack: &'a str, needle: &str) -> Option<&'a str> {
        if needle.is_empty() || haystack.len() < needle.len() { return None; }
        let target = needle.as_bytes();
        for idx in 0..=(haystack.len() - target.len()) {
            if haystack.is_char_boundary(idx) && haystack.is_char_boundary(idx + target.len()) && haystack.as_bytes()[idx..idx + target.len()].eq_ignore_ascii_case(target) {
                return Some(&haystack[idx..idx + target.len()]);
            }
        }
        None
    }
    fn first_phrase(text: &str) -> &str {
        let trimmed = text.trim();
        if trimmed.is_empty() { return ""; }
        let mut words = 0usize;
        let mut end = trimmed.len();
        let mut in_word = false;
        for (idx, ch) in trimmed.char_indices() {
            if ch.is_whitespace() {
                if in_word {
                    words += 1;
                    in_word = false;
                    if words >= 4 { end = idx; break; }
                }
            } else if matches!(ch, '.' | '!' | '?' | '\n' | '\r') && words >= 1 {
                end = idx;
                break;
            } else {
                in_word = true;
            }
        }
        trimmed[..end].trim_end_matches(|c: char| c.is_ascii_punctuation() || c.is_whitespace())
    }
    fn study_note_arguments() -> Value {
        json!({
            "title": "Make vs Do Collocations",
            "category": "Collocation",
            "cefr": "B2",
            "corePrinciple": "Use make for creating outcomes, decisions, or discoveries (make a breakthrough, make a mistake) and do for ongoing tasks or activities.",
            "learnerOriginal": "Teams did a breakthrough.",
            "learnerRevised": "Teams made a breakthrough.",
            "contrastPairs": [{ "incorrect": "do a breakthrough", "correct": "make a breakthrough", "note": "outcome noun collocation" }],
            "practiceCues": ["Scan analytical drafts for do/did before nouns of creation or discovery."]
        })
    }
    struct EvalPattern {
        needle: &'static str,
        category: &'static str,
        concept: &'static str,
        tag: &'static str,
        replacement: &'static str,
        explanation: &'static str,
        cue: &'static str,
    }
    fn evaluation_arguments(user: &str) -> Value {
        let payload: Value = serde_json::from_str(user).unwrap_or(Value::Null);
        let submission = payload["learnerSubmission"]["response"].as_str().unwrap_or(user);
        let patterns = [
            EvalPattern { needle: "have been studied", category: "grammar", concept: "Present Perfect Continuous", tag: "active-vs-passive-progressive", replacement: "have been studying", explanation: "Active ongoing actions require have been + verb-ing rather than a passive participle.", cue: "Check whether the grammatical subject performs the ongoing action." },
            EvalPattern { needle: "did a major breakthrough", category: "collocation", concept: "Make vs Do Collocations", tag: "verb-noun-collocation", replacement: "made a major breakthrough", explanation: "Breakthrough collocates with make or achieve rather than do.", cue: "Pair nouns of discovery with make or achieve." },
            EvalPattern { needle: "did a breakthrough", category: "collocation", concept: "Make vs Do Collocations", tag: "verb-noun-collocation", replacement: "made a breakthrough", explanation: "Breakthrough collocates with make or achieve rather than do.", cue: "Pair nouns of discovery with make or achieve." },
            EvalPattern { needle: "do a breakthrough", category: "collocation", concept: "Make vs Do Collocations", tag: "verb-noun-collocation", replacement: "make a breakthrough", explanation: "Breakthrough collocates with make or achieve rather than do.", cue: "Pair nouns of discovery with make or achieve." },
            EvalPattern { needle: "do a mistake", category: "collocation", concept: "Make vs Do Collocations", tag: "verb-noun-collocation", replacement: "make a mistake", explanation: "Mistake collocates with make rather than do.", cue: "Notice fixed make + noun outcome collocations." },
            EvalPattern { needle: "did a mistake", category: "collocation", concept: "Make vs Do Collocations", tag: "verb-noun-collocation", replacement: "made a mistake", explanation: "Mistake collocates with make rather than do.", cue: "Notice fixed make + noun outcome collocations." },
            EvalPattern { needle: "depends of", category: "collocation", concept: "Verb Preposition Collocations", tag: "verb-preposition", replacement: "depends on", explanation: "Verbs of reliance (depend, rely, count) take the preposition on.", cue: "Check prepositions after depend and rely." },
            EvalPattern { needle: "impact to", category: "collocation", concept: "Noun Preposition Collocations", tag: "noun-preposition", replacement: "impact on", explanation: "Nouns of influence (impact, effect) take on rather than to.", cue: "Check prepositions following impact and effect." },
        ];
        let mut issues = Vec::new();
        let mut proposals = Vec::new();
        for pat in patterns {
            if let Some(quote) = find_ascii_ci(submission, pat.needle) {
                issues.push(json!({
                    "category": pat.category,
                    "concept": pat.concept,
                    "errorTag": pat.tag,
                    "exactQuote": quote,
                    "occurrence": 1,
                    "replacement": pat.replacement,
                    "explanation": pat.explanation,
                    "noticingCue": pat.cue,
                    "severity": "moderate",
                    "band": "B2",
                    "studyNoteTitle": pat.concept
                }));
                let ledger_cat = if pat.category == "grammar" { "Grammar" } else { "Collocation" };
                proposals.push(json!({
                    "title": pat.concept,
                    "category": ledger_cat,
                    "cefr": "B2",
                    "corePrinciple": pat.explanation,
                    "learnerOriginal": quote,
                    "learnerRevised": pat.replacement,
                    "contrastPairs": [{ "incorrect": quote, "correct": pat.replacement, "note": "target pattern" }],
                    "practiceCues": [pat.cue]
                }));
                if issues.len() >= 3 { break; }
            }
        }
        if issues.is_empty() {
            let quote = first_phrase(submission);
            if !quote.is_empty() {
                let replacement = format!("Notably, {quote}");
                issues.push(json!({
                    "category": "register",
                    "concept": "Academic Hedging Verbs",
                    "errorTag": "analytical-framing",
                    "exactQuote": quote,
                    "occurrence": 1,
                    "replacement": replacement,
                    "explanation": "Adding calibrated discourse framing sharpens analytical register toward C1.",
                    "noticingCue": "Consider how your opening clause signals stance or scope.",
                    "severity": "minor",
                    "band": "B2",
                    "studyNoteTitle": "Academic Hedging Verbs"
                }));
                proposals.push(json!({
                    "title": "Academic Hedging Verbs",
                    "category": "Register",
                    "cefr": "C1",
                    "corePrinciple": "Calibrate analytical claims with precise stance and hedging verbs rather than flat assertions.",
                    "learnerOriginal": quote,
                    "learnerRevised": replacement,
                    "contrastPairs": [{ "incorrect": "AI changes everything.", "correct": "AI appears poised to reshape analytical workflows.", "note": "measured C1 stance" }],
                    "practiceCues": ["Qualify broad predictions with a concrete scope or hedging verb."]
                }));
            }
        }
        for connector in ["although", "whereas", "while", "however"] {
            if let Some(quote) = find_ascii_ci(submission, connector) {
                issues.push(json!({
                    "category": "strength",
                    "concept": "Concessive Discourse Framing",
                    "errorTag": "",
                    "exactQuote": quote,
                    "occurrence": 1,
                    "replacement": "",
                    "explanation": "Effective contrastive framing connecting competing viewpoints.",
                    "noticingCue": "",
                    "severity": "minor",
                    "band": "B2",
                    "studyNoteTitle": ""
                }));
                break;
            }
        }
        json!({
            "cefrEstimate": "B2",
            "evaluationLabel": "B2",
            "score": 74,
            "rubric": { "range": 75, "accuracy": 70, "coherence": 78, "register": 73 },
            "summary": "Clear B2 analytical structure with actionable aspect and collocation refinements.",
            "issues": issues,
            "strengths": ["Clear paragraph progression and concrete examples"],
            "reformulation": "Researchers have been studying intelligent tools for years and have made major breakthroughs when human judgment guides adoption.",
            "studyNoteProposals": proposals,
            "nextFocus": ["Make vs Do Collocations", "Present Perfect Continuous"]
        })
    }
    fn curriculum_arguments(user: &str) -> Value {
        let payload: Value = serde_json::from_str(user).unwrap_or(Value::Null);
        let custom_topic = payload["customTopic"].as_str().unwrap_or("").trim();
        let requested_mode = payload["requestedMode"]
            .as_str()
            .filter(|m| matches!(*m, "writing" | "grammar" | "vocabulary" | "speaking"))
            .unwrap_or("writing");
        let band = payload["profile"]["overall"]["level"]
            .as_str()
            .filter(|b| matches!(*b, "A1" | "A2" | "B1" | "B2" | "C1" | "C2"))
            .unwrap_or("B2");
        let due_concept = payload["dueConcepts"]
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|item| item["concept"].as_str())
            .unwrap_or("Present Perfect Continuous");
        let writing_topic = if custom_topic.is_empty() { "The Future of AI" } else { custom_topic };
        let ex_strand = if matches!(requested_mode, "grammar" | "vocabulary") { "language-focused-learning" } else { "meaning-focused-output" };
        json!({
            "recommendedMode": requested_mode,
            "options": [
                {
                    "mode": "writing",
                    "strand": "meaning-focused-output",
                    "title": format!("Analytical Essay: {writing_topic}"),
                    "topic": writing_topic,
                    "rationale": format!("Pushed Output weaving {due_concept} into {band} prose."),
                    "cefrTarget": band,
                    "targetConcepts": [due_concept, "Make vs Do Collocations"],
                    "pushedTargets": [
                        format!("Deploy {due_concept} accurately in context"),
                        "Include one concessive clause with although or whereas"
                    ],
                    "estimatedMinutes": 12
                },
                {
                    "mode": "grammar",
                    "strand": "language-focused-learning",
                    "title": format!("Grammar Lab: {due_concept}"),
                    "topic": due_concept,
                    "rationale": format!("Targeted transformations reinforcing {due_concept}."),
                    "cefrTarget": band,
                    "targetConcepts": [due_concept],
                    "pushedTargets": [],
                    "estimatedMinutes": 8
                },
                {
                    "mode": "vocabulary",
                    "strand": "language-focused-learning",
                    "title": "Vocabulary & Nuance: Make vs Do Collocations",
                    "topic": "Make vs Do Collocations",
                    "rationale": "High-frequency verb-noun collocations in analytical writing.",
                    "cefrTarget": band,
                    "targetConcepts": ["Make vs Do Collocations"],
                    "pushedTargets": [],
                    "estimatedMinutes": 8
                },
                {
                    "mode": "speaking",
                    "strand": "fluency",
                    "title": format!("Speaking Studio: {writing_topic}"),
                    "topic": writing_topic,
                    "rationale": "60–90 second structured spoken viewpoint.",
                    "cefrTarget": band,
                    "targetConcepts": [due_concept],
                    "pushedTargets": ["Frame one contrast smoothly with although or while"],
                    "estimatedMinutes": 6
                }
            ],
            "exercise": {
                "include": true,
                "mode": requested_mode,
                "strand": ex_strand,
                "title": format!("Practice: {writing_topic}"),
                "topic": writing_topic,
                "cefrTarget": band,
                "prompt": format!("Examine how {writing_topic} shapes everyday work and judgment. Weigh one clear benefit against one trade-off in 140–200 words."),
                "talkingPoints": [
                    "Your main observation or concrete example",
                    "One important trade-off or counter-argument",
                    "A practical takeaway"
                ],
                "targetConcepts": [due_concept],
                "pushedTargets": [
                    format!("Deploy {due_concept} accurately at least once"),
                    "Include one concessive clause with although or whereas"
                ],
                "drills": []
            }
        })
    }
    pub fn respond(request: &AgentRequest) -> Result<Value, String> {
        let users: Vec<&str> = request.input.iter().filter(|item| item["role"] == "user").filter_map(|item| item["content"].as_str()).collect();
        let user = users.last().copied().unwrap_or(""); let lower = user.to_lowercase();
        let call = |name: &str, arguments: Value| json!({ "output": [{ "type": "function_call", "call_id": format!("fixture-{name}-{}", request.input.len()), "name": name, "arguments": arguments.to_string() }] });
        let has_tool = |name: &str| request.tools.iter().any(|tool| tool["type"] == "function" && tool["name"] == name);
        if lower.contains("simulate offline") { return Err("Fixture provider is offline.".to_owned()); }
        if has_tool("report_language_evaluation") {
            return Ok(call("report_language_evaluation", evaluation_arguments(user)));
        }
        if has_tool("propose_language_curriculum") {
            return Ok(call("propose_language_curriculum", curriculum_arguments(user)));
        }
        if has_tool("propose_study_note_card") { return Ok(call("propose_study_note_card", study_note_arguments())); }
        if has_tool("propose_note_synthesis") {
            let payload: Value = serde_json::from_str(user).unwrap_or(Value::Null);
            let active_title = payload["activeNote"]["title"].as_str().unwrap_or("Active Note");
            let neighbor_count = payload["linkedNeighborhood"].as_array().map_or(0, Vec::len);
            return Ok(call("propose_note_synthesis", json!({
                "title": format!("Synthesis: {active_title}"),
                "summary": format!("Synthesized {active_title} across {neighbor_count} linked notes."),
                "markdown": format!("- Core thread from [[{active_title}]] connected with {neighbor_count} linked note(s).")
            })));
        }
        Err("Unsupported Language request.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credentials_are_isolated_and_never_exposed_in_status() {
        let first = Assistant::default(); let second = Assistant::default();
        first.set_key(Some("sk-test-not-a-real-credential".to_owned())).unwrap();
        assert!(first.key().unwrap().is_some()); assert!(second.key().unwrap().is_none());
        assert!(first.set_key(Some("unsafe\r\nheader".to_owned())).is_err());
        first.set_key(None).unwrap(); assert!(first.key().unwrap().is_none());
        assert_eq!(serde_json::to_string(&ConnectionStatus { configured: true }).unwrap(), "{\"configured\":true}");
    }
    #[test]
    fn requests_disable_remote_storage_and_bound_language_requests() {
        let mut request = AgentRequest { effort: "low".into(), provider: Provider::Openai, model: "gpt-6.1-sol".to_owned(), instructions: "Help with notes".to_owned(), input: vec![json!({"role":"user","content":"Hello"})], tools: vec![json!({"type":"function","name":"report_language_evaluation"})] };
        let parsed: Value = serde_json::from_slice(&request.body().unwrap()).unwrap();
        assert_eq!(parsed["store"], false); assert_eq!(parsed["parallel_tool_calls"], false);
        request.model = "bad\nmodel".to_owned(); assert!(request.body().is_err());
        request.model = "valid-model".to_owned(); request.instructions = "x".repeat(100_001); assert!(request.body().is_err());
    }
    #[test]
    fn local_audio_validation_checks_size_and_mime_without_multipart_allocation() {
        assert_eq!(validate_audio_input(b"audio-bytes", "audio/mp4;codecs=mp4a", "local").unwrap(), ("audio/mp4", "m4a"));
        assert!(validate_audio_input(b"", "audio/mp4", "local").is_err());
        assert!(validate_audio_input(b"audio-bytes", "application/octet-stream", "local").is_err());
        assert!(validate_audio_input(&vec![0u8; 20 * 1024 * 1024 + 1], "audio/wav", "local").is_err());
    }

    #[test]
    fn audio_has_format_metadata_and_refuses_header_injection_and_oversize_data() {
        let (content_type, body) = audio_body(b"recorded-audio", "audio/mp4;codecs=mp4a.40.2", "gpt-transcribe").unwrap();
        assert!(content_type.starts_with("multipart/form-data; boundary="));
        let text = String::from_utf8(body).unwrap(); assert!(text.contains("recording.m4a")); assert!(text.contains("gpt-transcribe"));
        assert!(audio_body(b"data", "audio/mp4\r\nInjected: true", "gpt-transcribe").is_err());
        assert!(audio_body(&[], "audio/mp4", "gpt-transcribe").is_err());
        let (header, _) = audio_body(b"epizen-audio-boundary", "audio/wav", "gpt-transcribe").unwrap();
        assert!(header.ends_with("boundaryx"));
        let (_, router) = audio_body(b"recorded-audio", "audio/webm;codecs=opus", "microsoft/mai-transcribe-2").unwrap();
        let router = String::from_utf8(router).unwrap();
        assert!(router.contains("microsoft/mai-transcribe-2"));
        assert!(router.contains("recording.webm"));
        assert!(audio_body(b"recorded-audio", "audio/mp4", "injected\r\nmodel").is_err());
    }
    #[tokio::test]
    async fn cancellation_handles_early_requests_active_requests_and_releases_the_slot() {
        let assistant = Assistant::default();
        assistant.cancel("early".to_owned());
        assert!(assistant.begin("early".to_owned()).is_err());
        let pending = assistant.begin("active".to_owned()).unwrap();
        assert!(assistant.begin("active".to_owned()).is_err());
        assistant.cancel("active".to_owned());
        let error = Net::new().unwrap().assistant_post("responses", "test", "application/json", vec![], &pending.cancel).await.unwrap_err();
        assert!(error.contains("cancelled"));
        drop(pending);
        assert!(assistant.begin("active".to_owned()).is_ok());
    }
    #[test]
    fn language_fixtures_return_deterministic_evaluations_curricula() {
        let eval_payload = json!({
            "learnerSubmission": {
                "response": "Researchers have been studied AI systems, although teams did a breakthrough."
            }
        });
        let eval_req = AgentRequest {
            effort: "default".into(),
            provider: Provider::Codex,
            model: "gpt-6.1-sol".into(),
            instructions: "Evaluate".into(),
            input: vec![json!({ "role": "user", "content": eval_payload.to_string() })],
            tools: vec![json!({ "type": "function", "name": "report_language_evaluation" })],
        };
        let eval_out = fixtures::respond(&eval_req).unwrap();
        assert_eq!(eval_out["output"][0]["name"], "report_language_evaluation");
        let eval_args: Value = serde_json::from_str(eval_out["output"][0]["arguments"].as_str().unwrap()).unwrap();
        assert_eq!(eval_args["issues"][0]["exactQuote"], "have been studied");
        assert_eq!(eval_args["issues"][1]["exactQuote"], "did a breakthrough");

        let curr_payload = json!({
            "requestedMode": "writing",
            "customTopic": "the future of AI",
            "profile": { "overall": { "level": "B2" } },
            "dueConcepts": [{ "concept": "Present Perfect Continuous" }]
        });
        let curr_req = AgentRequest {
            effort: "default".into(),
            provider: Provider::Codex,
            model: "gpt-6.1-sol".into(),
            instructions: "Curriculum".into(),
            input: vec![json!({ "role": "user", "content": curr_payload.to_string() })],
            tools: vec![json!({ "type": "function", "name": "propose_language_curriculum" })],
        };
        let curr_out = fixtures::respond(&curr_req).unwrap();
        assert_eq!(curr_out["output"][0]["name"], "propose_language_curriculum");
        let curr_args: Value = serde_json::from_str(curr_out["output"][0]["arguments"].as_str().unwrap()).unwrap();
        assert_eq!(curr_args["exercise"]["topic"], "the future of AI");
    }
    #[test]
    fn note_synthesis_request_is_validated_and_fixture_supported() {
        let payload = json!({
            "activeNote": { "title": "Systems Thinking", "path": "Notes/Systems Thinking.md", "body": "Feedback loops drive behavior." },
            "linkedNeighborhood": [{ "title": "Compounding", "path": "Notes/Compounding.md", "relation": "Related to (outgoing)", "excerpt": "Small gains add up." }]
        });
        let req = AgentRequest {
            effort: "default".into(),
            provider: Provider::Codex,
            model: "gpt-6.1-sol".into(),
            instructions: "Synthesize".into(),
            input: vec![json!({ "role": "user", "content": payload.to_string() })],
            tools: vec![json!({ "type": "function", "name": "propose_note_synthesis" })],
        };
        assert!(req.body().is_ok());
        let out = fixtures::respond(&req).unwrap();
        assert_eq!(out["output"][0]["name"], "propose_note_synthesis");
        let args: Value = serde_json::from_str(out["output"][0]["arguments"].as_str().unwrap()).unwrap();
        assert_eq!(args["title"], "Synthesis: Systems Thinking");
    }
    #[test]
    fn assistant_models_enforces_main_window_acl_and_deterministic_fixture_output() {
        assert!(workspace_label_allowed("main").is_ok());
        assert!(workspace_label_allowed("tray").is_err());
        assert!(workspace_label_allowed("capture").is_err());

        let codex = fixture_models(Provider::Codex);
        assert_eq!(codex.provider, "codex");
        assert_eq!(codex.source, "fixture");
        assert!(!codex.stale);
        assert_eq!(codex.cache_age_seconds, None);
        assert_eq!(
            codex.models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            vec!["gpt-6.1-sol", "gpt-6.2-sol", "gpt-6.3-astra"]
        );

        let openai = fixture_models(Provider::Openai);
        assert_eq!(openai.provider, "openai");
        assert_eq!(openai.source, "fixture");
        assert_eq!(openai.models.len(), 3);
    }

    #[test]
    fn transcription_defaults_to_local_even_for_openai_and_requires_recipient_matched_consent() {
        assert_eq!(resolve_transcription_route(None, Some(Provider::Openai)).unwrap(), TranscriptionRoute::Local);
        assert_eq!(resolve_transcription_route(None, None).unwrap(), TranscriptionRoute::Local);
        assert_eq!(resolve_transcription_route(None, Some(Provider::Codex)).unwrap(), TranscriptionRoute::Local);

        assert_eq!(
            resolve_transcription_route(
                Some(voice::VoiceSettings { provider: voice::VoiceProvider::Local, model: String::new(), cloud_consent: None }),
                Some(Provider::Openai),
            ).unwrap(),
            TranscriptionRoute::Local
        );

        let openai_err = resolve_transcription_route(
            Some(voice::VoiceSettings { provider: voice::VoiceProvider::Openai, model: "gpt-transcribe".into(), cloud_consent: None }),
            Some(Provider::Openai),
        ).unwrap_err();
        assert!(openai_err.contains("OpenAI API"));

        let router_err = resolve_transcription_route(
            Some(voice::VoiceSettings { provider: voice::VoiceProvider::Openrouter, model: "openai/whisper-1".into(), cloud_consent: None }),
            Some(Provider::Codex),
        ).unwrap_err();
        assert!(router_err.contains("OpenRouter"));

        let mismatch_err = resolve_transcription_route(
            Some(voice::VoiceSettings {
                provider: voice::VoiceProvider::Openrouter,
                model: "openai/whisper-1".into(),
                cloud_consent: Some(voice::VoiceCloudConsent {
                    provider: voice::VoiceProvider::Openai,
                    version: voice::VOICE_CLOUD_CONSENT_VERSION,
                    accepted_at: "2026-12-29T12:00:00Z".into(),
                    model: None,
                }),
            }),
            Some(Provider::Codex),
        ).unwrap_err();
        assert!(mismatch_err.contains("OpenRouter"));

        // Unscoped or stale-model OpenRouter grants are rejected before any upload.
        let unscoped_router_err = resolve_transcription_route(
            Some(voice::VoiceSettings {
                provider: voice::VoiceProvider::Openrouter,
                model: "microsoft/mai-transcribe-2".into(),
                cloud_consent: Some(voice::VoiceCloudConsent {
                    provider: voice::VoiceProvider::Openrouter,
                    version: voice::VOICE_CLOUD_CONSENT_VERSION,
                    accepted_at: "2026-12-29T12:00:00Z".into(),
                    model: None,
                }),
            }),
            Some(Provider::Codex),
        ).unwrap_err();
        assert!(unscoped_router_err.contains("microsoft/mai-transcribe-2"));

        let stale_model_err = resolve_transcription_route(
            Some(voice::VoiceSettings {
                provider: voice::VoiceProvider::Openrouter,
                model: "microsoft/mai-transcribe-2".into(),
                cloud_consent: Some(voice::VoiceCloudConsent {
                    provider: voice::VoiceProvider::Openrouter,
                    version: voice::VOICE_CLOUD_CONSENT_VERSION,
                    accepted_at: "2026-12-29T12:00:00Z".into(),
                    model: Some("openai/whisper-1".into()),
                }),
            }),
            Some(Provider::Codex),
        ).unwrap_err();
        assert!(stale_model_err.contains("microsoft/mai-transcribe-2"));

        assert_eq!(
            resolve_transcription_route(
                Some(voice::VoiceSettings {
                    provider: voice::VoiceProvider::Openai,
                    model: "gpt-transcribe".into(),
                    cloud_consent: Some(voice::VoiceCloudConsent {
                        provider: voice::VoiceProvider::Openai,
                        version: voice::VOICE_CLOUD_CONSENT_VERSION,
                        accepted_at: "2026-12-29T12:00:00Z".into(),
                        model: None,
                    }),
                }),
                Some(Provider::Openai),
            ).unwrap(),
            TranscriptionRoute::Cloud {
                provider: voice::VoiceProvider::Openai,
                endpoint: "audio/transcriptions",
                model: "gpt-transcribe".into(),
            }
        );

        assert_eq!(
            resolve_transcription_route(
                Some(voice::VoiceSettings {
                    provider: voice::VoiceProvider::Openrouter,
                    model: "microsoft/mai-transcribe-2".into(),
                    cloud_consent: Some(voice::VoiceCloudConsent {
                        provider: voice::VoiceProvider::Openrouter,
                        version: voice::VOICE_CLOUD_CONSENT_VERSION,
                        accepted_at: "2026-12-29T12:00:00Z".into(),
                        model: Some("microsoft/mai-transcribe-2".into()),
                    }),
                }),
                Some(Provider::Codex),
            ).unwrap(),
            TranscriptionRoute::Cloud {
                provider: voice::VoiceProvider::Openrouter,
                endpoint: "openrouter/transcriptions",
                model: "microsoft/mai-transcribe-2".into(),
            }
        );
    }
}
