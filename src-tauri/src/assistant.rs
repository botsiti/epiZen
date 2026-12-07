//! The AI connection. Keys live in macOS Keychain; tests use an isolated in-memory credential.
//! API network bytes pass through net.rs; the Codex adapter owns its CLI lifecycle.
//! Model replies cannot directly execute Epizen native commands.
// Test builds use deterministic providers and must never discover real CLI credentials.
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
mod codex;
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
mod process;
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
mod speech;
pub mod voice;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{Manager, State, ipc::Response};
use crate::net::Net;
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;

fn workspace_only(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" { Ok(()) } else { Err("Assistant requests are owned by the main workspace.".to_owned()) }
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
pub async fn assistant_show_workspace(window: tauri::WebviewWindow, state: State<'_, std::sync::RwLock<crate::VaultState>>, root: String) -> Result<(), String> {
    workspace_only(&window)?;
    if state.read().unwrap_or_else(|p| p.into_inner()).vault()?.root() != root { return Err("The vault changed.".to_owned()); }
    window.unminimize().map_err(|error| error.to_string())?;
    crate::companion_display::show(&window)?;
    if !cfg!(feature = "e2e") && std::env::var_os("EPIZEN_PREVIEW_DESKTOP_ONLY").is_none() { window.set_focus().map_err(|error| error.to_string())?; }
    Ok(())
}
#[tauri::command]
pub async fn assistant_read_note(window: tauri::WebviewWindow, state: State<'_, std::sync::RwLock<crate::VaultState>>, root: String, path: String) -> Result<String, String> {
    workspace_only(&window)?;
    let guard = state.read().unwrap_or_else(|p| p.into_inner());
    let vault = guard.vault()?;
    if vault.root() != root { return Err("The vault changed.".to_owned()); }
    vault.read_note(&path).map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn assistant_apply_note(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, state: State<'_, std::sync::RwLock<crate::VaultState>>, settings: State<'_, crate::Settings>, action: crate::assistant_writes::NoteAction) -> Result<String, String> {
    workspace_only(&window)?;
    let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
    let guard = state.read().unwrap_or_else(|p| p.into_inner());
    crate::assistant_writes::apply_note(guard.vault()?, &settings, &action)
}
#[tauri::command]
pub async fn assistant_prepare_cover(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, state: State<'_, std::sync::RwLock<crate::VaultState>>, settings: State<'_, crate::Settings>, net: State<'_, Net>, action: crate::assistant_writes::CoverAction) -> Result<String, String> {
    workspace_only(&window)?;
    {
        let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
        let guard = state.read().unwrap_or_else(|p| p.into_inner());
        if let Some(path) = crate::assistant_writes::cover_status(guard.vault()?, &settings, &action)? { return Ok(path); }
    }
    let bytes = net.image(&action.url).await.map_err(|error| format!("The cover could not be downloaded: {error}. Retry this save when the catalogue is available; no note was created."))?;
    let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
    let guard = state.read().unwrap_or_else(|p| p.into_inner());
    crate::assistant_writes::apply_cover(guard.vault()?, &settings, &action, &bytes)
}
#[tauri::command]
pub async fn assistant_abandon_action(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, state: State<'_, std::sync::RwLock<crate::VaultState>>, settings: State<'_, crate::Settings>, root: String, id: String) -> Result<(), String> {
    workspace_only(&window)?;
    let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
    let guard = state.read().unwrap_or_else(|p| p.into_inner());
    if guard.vault()?.root() != root { return Err("The vault changed.".to_owned()); }
    crate::assistant_writes::abandon(&settings, &root, &id)
}
#[tauri::command]
pub async fn assistant_list_chats(window: tauri::WebviewWindow, settings: State<'_, crate::Settings>, root: String) -> Result<Vec<Value>, String> {
    workspace_only(&window)?;
    settings.assistant_chats(&root).map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn assistant_search_chats(window: tauri::WebviewWindow, settings: State<'_, crate::Settings>, root: String, query: String, exclude_message: Option<String>) -> Result<Vec<Value>, String> {
    workspace_only(&window)?;
    settings.search_assistant_chats(&root, &query, exclude_message.as_deref()).map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn assistant_load_chat(window: tauri::WebviewWindow, settings: State<'_, crate::Settings>, root: String, id: String) -> Result<Value, String> {
    workspace_only(&window)?;
    settings.assistant_chat(&root, &id).map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn assistant_save_chat(window: tauri::WebviewWindow, settings: State<'_, crate::Settings>, root: String, id: String, state: Value, expected_revision: u64) -> Result<u64, String> {
    workspace_only(&window)?;
    settings.save_assistant_chat(&root, &id, state, expected_revision).map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn assistant_has_message(window: tauri::WebviewWindow, settings: State<'_, crate::Settings>, root: String, id: String) -> Result<bool, String> {
    workspace_only(&window)?;
    settings.assistant_has_message(&root, &id).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn assistant_apply_calendar(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, state: State<'_, std::sync::RwLock<crate::VaultState>>, settings: State<'_, crate::Settings>, calendars: State<'_, crate::CalendarWorkspace>, action: crate::assistant_writes::CalendarAction) -> Result<String, String> {
    workspace_only(&window)?;
    let _write = assistant.writes.lock().unwrap_or_else(|p| p.into_inner());
    let guard = state.read().unwrap_or_else(|p| p.into_inner());
    if guard.vault()?.root() != action.root { return Err("The vault changed. This event was not created.".to_owned()); }
    crate::assistant_writes::apply_calendar(calendars.inner(), &settings, &action)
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
        { Err("The assistant requires macOS Keychain.".to_owned()) }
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
        { Err("The assistant requires macOS Keychain.".to_owned()) }
    }
    fn required_key(&self) -> Result<String, String> { self.key()?.ok_or_else(|| "Connect your AI account in Spike’s settings first.".to_owned()) }
}
#[tauri::command]
pub fn assistant_cancel(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, request_id: String) -> Result<(), String> {
    if window.label() == crate::prompt::LABEL { assistant.cancel(format!("prompt:{request_id}")); }
    else { workspace_only(&window)?; assistant.cancel(request_id); }
    Ok(())
}

#[tauri::command]
pub async fn assistant_open_url(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    workspace_only(&window)?;
    let parsed = reqwest::Url::parse(&url).map_err(|_| "This link is invalid.".to_owned())?;
    if !matches!(parsed.scheme(), "https" | "http") || parsed.host_str().is_none() || !parsed.username().is_empty() || parsed.password().is_some() { return Err("Only normal web links can be opened.".to_owned()); }
    if cfg!(any(test, feature = "e2e")) { return Ok(()); }
    std::process::Command::new("/usr/bin/open").arg(parsed.as_str()).spawn().map(|_| ()).map_err(|_| "Couldn’t open your browser.".to_owned())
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
pub async fn assistant_connection(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, provider: Option<Provider>) -> Result<ConnectionStatus, String> {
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
pub async fn assistant_set_key(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, key: Option<String>) -> Result<ConnectionStatus, String> {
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
        if !matches!(self.effort.as_str(), "default" | "low" | "medium" | "high" | "xhigh") { return Err("Choose a supported reasoning effort.".into()); }
        if self.model.is_empty() || self.model.len() > 128 || !self.model.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b)) {
            return Err("Choose a valid model identifier.".to_owned());
        }
        if self.instructions.len() > 100_000 || self.input.is_empty() || self.input.len() > 400 || self.tools.len() > 40 {
            return Err("This conversation is too large. Start a new conversation.".to_owned());
        }
        let mut body = json!({
            "model": self.model, "instructions": self.instructions, "input": self.input,
            "tools": self.tools, "store": false, "parallel_tool_calls": false, "max_output_tokens": 5000,
            "include": ["reasoning.encrypted_content"],
        });
        if self.effort != "default" { body["reasoning"] = json!({"effort": self.effort}); }
        let bytes = serde_json::to_vec(&body).map_err(|_| "Couldn’t prepare this conversation.".to_owned())?;
        if bytes.len() > 1_000_000 { return Err("This conversation is too large. Start a new conversation.".to_owned()); }
        Ok(bytes)
    }
}
#[tauri::command]
pub async fn assistant_respond(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, net: State<'_, Net>, settings: State<'_, crate::Settings>, request: AgentRequest, request_id: String) -> Result<Value, String> {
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

fn audio_body(audio: &[u8], mime: &str, model: &str) -> Result<(String, Vec<u8>), String> {
    voice::validate_model(model)?;
    if audio.is_empty() || audio.len() > 20 * 1024 * 1024 { return Err("Record up to 20 MB of audio at a time.".to_owned()); }
    let (mime, extension) = match mime.split(';').next().unwrap_or("") {
        "audio/mp4" | "video/mp4" => ("audio/mp4", "m4a"),
        "audio/webm" | "video/webm" => ("audio/webm", "webm"),
        "audio/wav" | "audio/x-wav" => ("audio/wav", "wav"),
        "audio/ogg" => ("audio/ogg", "ogg"),
        _ => return Err("This microphone recording format is unsupported.".to_owned()),
    };
    let mut boundary = "epizen-audio-boundary".to_owned();
    while audio.windows(boundary.len()).any(|part| part == boundary.as_bytes()) { boundary.push('x'); }
    let mut body = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{model}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"recording.{extension}\"\r\nContent-Type: {mime}\r\n\r\n").into_bytes();
    body.extend_from_slice(audio);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    Ok((format!("multipart/form-data; boundary={boundary}"), body))
}
#[tauri::command]
pub async fn assistant_transcribe(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, net: State<'_, Net>, settings: State<'_, crate::Settings>, request: AudioRequest, request_id: String) -> Result<String, String> {
    let request_id = if window.label() == crate::prompt::LABEL {
        crate::prompt::authorize_voice(window.app_handle(), request.root.as_deref())?;
        format!("prompt:{request_id}")
    } else { workspace_only(&window)?; request_id };
    let AudioRequest { audio, mime, provider, voice, root: _ } = request;
    let voice = voice.unwrap_or(voice::VoiceSettings { provider: if provider.unwrap_or_default() == Provider::Codex { voice::VoiceProvider::Local } else { voice::VoiceProvider::Openai }, model: "gpt-transcribe".to_owned() });
    let pending = assistant.begin(request_id)?;
    let (content_type, body) = audio_body(&audio, &mime, if voice.provider == voice::VoiceProvider::Local { "local" } else { &voice.model })?;
    #[cfg(feature = "e2e")]
    if audio.starts_with(b"EPIZEN_VOICE_FIXTURE") { return Ok("Remember that I prefer voice notes.".to_owned()); }
    #[cfg(any(test, feature = "e2e"))]
    if audio.starts_with(b"EPIZEN_LANGUAGE_VOICE_FIXTURE") {
        return Ok("Remote work helps creative teams focus deeply, although teams sometimes do a mistake when they replace every discussion with short messages.".to_owned());
    }
    if voice.provider == voice::VoiceProvider::Local {
        #[cfg(any(test, feature = "e2e"))]
        if std::env::var("EPIZEN_LOCAL_SPEECH_CHECK").as_deref() != Ok("1") {
            return Err("No local speech fixture was provided.".to_owned());
        }
        // Explicit local-only native verification can exercise Speech with generated audio.
        // Normal unit/CI runs stay fake; remote-provider I/O remains disabled in all test builds.
        return speech::transcribe(audio, mime, &pending.cancel, &settings.assistant_runtime_dir()).await;
    }
    let endpoint = if voice.provider == voice::VoiceProvider::Openrouter { "openrouter/transcriptions" } else { "audio/transcriptions" };
    let key = voice::key(&assistant, voice.provider)?.ok_or("Connect the selected voice provider in Spike’s settings first.")?;
    let bytes = net.assistant_post(endpoint, &key, &content_type, body, &pending.cancel).await?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "The transcription was unreadable.".to_owned())?;
    value["text"].as_str().map(str::to_owned).ok_or_else(|| "No speech was recognized in this recording.".to_owned())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AudioRequest { audio: Vec<u8>, mime: String, provider: Option<Provider>, voice: Option<voice::VoiceSettings>, root: Option<String> }

/// Deterministic provider for disposable native journeys. Never compiled into a production app.
#[cfg(any(test, feature = "e2e"))]
mod fixtures {
    use super::*;
    fn message(text: &str) -> Value { json!({ "output": [{ "type": "message", "role": "assistant", "content": [{ "type": "output_text", "text": text, "annotations": [] }] }] }) }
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
    fn clean_language_topic(raw: &str) -> String {
        let mut current = raw.trim();
        for prefix in [
            "please ", "let's ", "lets ", "writing: ", "writing ", "speaking: ", "speaking ",
            "grammar: ", "grammar ", "vocabulary: ", "vocabulary ", "vocab: ", "vocab ",
            "write an essay about ", "write a short essay about ", "write about ",
            "essay about ", "talk about ", "practice ",
        ] {
            if current.len() >= prefix.len() && current.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes()) {
                current = current.get(prefix.len()..).unwrap_or("").trim();
            }
        }
        let cleaned = current.trim_end_matches(['.', '?', '!']).trim();
        if cleaned.is_empty() { "The Future of AI".to_owned() } else { cleaned.to_owned() }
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
        let fixture: Value = serde_json::from_str(include_str!("../../test/fixtures/assistant/scenarios.json")).map_err(|_| "Invalid assistant fixture.".to_owned())?;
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
        if let Some(last) = request.input.last().filter(|item| item["type"] == "function_call_output") {
            let result: Value = serde_json::from_str(last["output"].as_str().unwrap_or("{}")).unwrap_or(Value::Null);
            if result["error"].is_string() { return Ok(message(&format!("I couldn’t complete that action: {}", result["error"].as_str().unwrap_or_default()))); }
            if result["value"]["opened"] == true { return Ok(message("Opened the requested page in Epizen.")); }
            if result["value"]["saved"] == true { return Ok(message(&format!("Saved. {}", result["value"]["description"].as_str().unwrap_or_default()))); }
            if lower.contains("with its cover") {
                let selected = result["value"].as_array().and_then(|items| items.iter().find(|item| item["title"] == "American Fiction")).ok_or("The fixture film was not found.")?;
                let routing: Value = request.instructions.lines().find_map(|line| line.strip_prefix("Available routing: ")).and_then(|line| serde_json::from_str(line).ok()).ok_or("Missing local routing.")?;
                return Ok(call("add_lookup_media", json!({ "id": selected["id"], "date": routing["yesterday"], "rating": "90", "thoughts": "I liked the cinematography. It is about identity and storytelling." })));
            }
            if lower.contains("previous conversations") {
                let found = result["value"].as_array().and_then(|items| items.iter().find(|item| item["role"] == "user" && item["excerpt"].as_str().is_some_and(|text| text.contains("missed a deadline"))));
                return Ok(message(&found.map(|item| format!("In an earlier conversation, you said: {}", item["excerpt"].as_str().unwrap_or_default())).unwrap_or_else(|| "I couldn’t find that earlier conversation.".to_owned())));
            }
            if lower.contains("plan two hours") {
                let calendar = result["value"].as_array().and_then(|items| items.iter().find(|item| item["writable"] == true)).and_then(|item| item["id"].as_str()).ok_or("No fixture calendar.")?;
                let date = user.split_whitespace().find(|word| word.len() == 10 && word.as_bytes()[4] == b'-' && word.as_bytes()[7] == b'-').ok_or("Missing fixture planning date.")?;
                return Ok(call("plan_block", json!({ "calendar": calendar, "date": date, "title": "code", "notes": "Feature X for Mr Suit", "minutes": 120, "start": "", "window": "morning" })));
            }
            if lower.contains("schedule") {
                let calendar = result["value"].as_array().and_then(|items| items.iter().find(|item| item["writable"] == true)).and_then(|item| item["id"].as_str()).ok_or("No fixture calendar.")?;
                let mut event = fixture["calendar"].clone(); event["calendar"] = json!(calendar); return Ok(call("create_event", event));
            }
            return Ok(message("The requested change was declined. Your notes are unchanged."));
        }
        let trimmed = user.trim();
        let trim_lower = trimmed.to_lowercase();
        if trim_lower.starts_with("/language") || trim_lower.starts_with("/english") {
            let raw_rest = if trim_lower.starts_with("/language") {
                trimmed.get(9..).unwrap_or("").trim()
            } else {
                trimmed.get(8..).unwrap_or("").trim()
            };
            let rest = if raw_rest.len() >= 7 && raw_rest.as_bytes()[..7].eq_ignore_ascii_case(b"english") && raw_rest.as_bytes().get(7).is_none_or(|b| b.is_ascii_whitespace()) {
                raw_rest.get(7..).unwrap_or("").trim()
            } else {
                raw_rest
            };
            let rest_lower = rest.to_lowercase();
            if rest.is_empty() || matches!(rest_lower.as_str(), "today" | "curriculum" | "plan" | "daily" | "studio" | "open") {
                return Ok(call("open_language", json!({ "date": "", "intent": "curriculum", "mode": "", "topic": "" })));
            }
            if matches!(rest_lower.as_str(), "test" | "placement" | "placement test" | "level" | "level test" | "level check" | "diagnostic" | "assess" | "assessment") {
                return Ok(call("open_language", json!({ "date": "", "intent": "placement", "mode": "", "topic": "" })));
            }
            if rest_lower == "check" || rest_lower.starts_with("check ") || rest_lower == "review" || rest_lower.starts_with("review ") || rest_lower == "grade" || rest_lower.starts_with("grade ") {
                if rest_lower.contains("study note") {
                    return Ok(call("propose_study_note", study_note_arguments()));
                }
                return Ok(call("open_language", json!({ "date": "", "intent": "check", "mode": "", "topic": "" })));
            }
            let mode = if rest_lower.contains("speak") {
                "speaking"
            } else if rest_lower.contains("grammar") {
                "grammar"
            } else if rest_lower.contains("vocab") || rest_lower.contains("collocation") {
                "vocabulary"
            } else {
                "writing"
            };
            let topic = clean_language_topic(rest);
            return Ok(call("create_language_exercise", json!({
                "mode": mode,
                "topic": topic,
                "title": "",
                "cefrLevel": "",
                "prompt": "",
                "pushedTargets": []
            })));
        }
        if lower.contains("propose a study note") || lower.contains("create a study note") {
            return Ok(call("propose_study_note", study_note_arguments()));
        }
        if lower.contains("with its cover") { return Ok(call("lookup_media", json!({ "kind": "film", "query": "American Fiction" }))); }
        if lower.contains("start cbt") || lower.contains("start a cbt") { return Ok(call("start_cbt", json!({}))); }
        if lower.contains("add my three study tasks") { return Ok(call("add_tasks", json!({ "date": "", "tasks": [{ "category": "business", "title": "Research marketing on X" }, { "category": "biology", "title": "Do the CRISPR course" }, { "category": "code", "title": "Add feature X to Mr Suit" }] }))); }
        if lower.contains("add a monthly biology quest") { return Ok(call("add_quest", json!({ "period": "month", "date": "", "title": "Finish the CRISPR course", "sphere": "Personal Growth", "tier": "common", "xp": 0, "target": 0 }))); }
        if lower.contains("save my monthly decisions") { return Ok(call("update_period_section", json!({ "period": "month", "date": "", "section": "decisions", "text": "I chose to focus on biology." }))); }
        if lower.contains("plan two hours") { return Ok(call("list_calendars", json!({}))); }
        if lower.contains("previous conversations") { return Ok(call("search_conversations", json!({ "query": "missed deadline" }))); }
        if lower.starts_with("create a note") { return Ok(call("create_note", fixture["ordinaryNote"].clone())); }
        if lower.contains("watched") { return Ok(call("add_media", fixture["movie"].clone())); }
        if lower.starts_with("remember") { return Ok(call("remember", json!({ "text": user.trim_start_matches("Remember ").trim_start_matches("remember ") }))); }
        if lower.contains("my preferences") {
            return Ok(message(if request.instructions.contains("short replies") { "You prefer short replies. That preference is in your profile note." } else { "I don’t have a saved preference about that yet." }));
        }
        if lower.contains("save this thought record") { return Ok(call("save_thought_record", fixture["thoughtRecord"].clone())); }
        if lower.contains("thought record") || lower.contains("cbt") { return Ok(message("We can work through this together. What happened, and what thought felt most painful?")); }
        if lower.contains("missed a deadline") { return Ok(message("That sounds frustrating. What emotions came up, and what evidence supports or challenges the thought that one missed deadline defines your work?")); }
        if lower.contains("schedule") { return Ok(call("list_calendars", json!({}))); }
        if lower.contains("save this link") { return Ok(call("capture_link", fixture["link"].clone())); }
        if user.contains("https://example.com/second-brain") { return Ok(json!({ "output": [{ "type": "message", "content": [{ "type": "output_text", "text": "The article describes keeping small, connected notes and reviewing them regularly.", "annotations": [{ "type": "url_citation", "title": "Connected notes", "url": "https://example.com/second-brain" }] }] }] })); }
        Ok(message("I’m here. We can capture something, make a plan, or talk through a thought record."))
    }
}
#[tauri::command]
pub async fn assistant_speak(window: tauri::WebviewWindow, assistant: State<'_, Assistant>, net: State<'_, Net>, settings: State<'_, crate::Settings>, text: String, request_id: String, provider: Option<Provider>) -> Result<Response, String> {
    workspace_only(&window)?;
    let pending = assistant.begin(request_id)?;
    if text.trim().is_empty() || text.chars().count() > 1200 || text.len() > 8000 { return Err("This reply is too long to read aloud in one request.".to_owned()); }
    if provider.unwrap_or_default() == Provider::Codex {
        #[cfg(any(test, feature = "e2e"))]
        { let _ = settings; return crate::net::pcm_wav(&vec![0; 48000]).map(Response::new); }
        #[cfg(not(any(test, feature = "e2e")))]
        return speech::speak(&text, &pending.cancel, &settings.assistant_runtime_dir()).await.map(Response::new);
    }
    let key = assistant.required_key()?;
    #[cfg(feature = "e2e")]
    if !key.is_empty() { return crate::net::pcm_wav(&vec![0; 48000]).map(Response::new); }
    net.assistant_speech(&key, &text, &pending.cancel).await.map(Response::new)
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
    fn requests_disable_remote_storage_and_bound_conversation_size() {
        let mut request = AgentRequest { effort: "low".into(), provider: Provider::Openai, model: "gpt-6.1-sol".to_owned(), instructions: "Help with notes".to_owned(), input: vec![json!({"role":"user","content":"Hello"})], tools: vec![] };
        let parsed: Value = serde_json::from_slice(&request.body().unwrap()).unwrap();
        assert_eq!(parsed["store"], false); assert_eq!(parsed["parallel_tool_calls"], false);
        request.model = "bad\nmodel".to_owned(); assert!(request.body().is_err());
        request.model = "valid-model".to_owned(); request.instructions = "x".repeat(100_001); assert!(request.body().is_err());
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
    fn language_fixtures_return_deterministic_evaluations_curricula_and_slash_actions() {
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

        let slash_req = AgentRequest {
            effort: "default".into(),
            provider: Provider::Codex,
            model: "gpt-6.1-sol".into(),
            instructions: "Spike".into(),
            input: vec![json!({ "role": "user", "content": "/english write an essay about the future of AI" })],
            tools: vec![json!({ "type": "function", "name": "create_language_exercise" })],
        };
        let slash_out = fixtures::respond(&slash_req).unwrap();
        assert_eq!(slash_out["output"][0]["name"], "create_language_exercise");
        let slash_args: Value = serde_json::from_str(slash_out["output"][0]["arguments"].as_str().unwrap()).unwrap();
        assert_eq!(slash_args["mode"], "writing");
        assert_eq!(slash_args["topic"], "the future of AI");
    }
}
