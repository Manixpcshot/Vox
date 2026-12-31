mod audio;
mod catalog;
mod download;
mod engine;
mod history;
mod mt;
mod paste;
mod quick;
mod settings;
mod shell;
mod text;
mod worker;

use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use audio::{MonitorHandle, RecorderHandle};
use settings::Settings;
use worker::Job;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub text: String,
    pub duration: f32,
    pub lang: String,
    pub ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    models_dir: String,
    recordings_dir: String,
    history_dir: String,
    data_dir: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PackInfo {
    id: String,
    file: String,
    langs: Vec<String>,
    bytes: u64,
    installed: bool,
    recommended: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Components {
    vad: bool,
    para: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    packs: Vec<PackInfo>,
    components: Components,
    models_dir: String,
}

pub struct AppState {
    pub(crate) data_dir: PathBuf,
    pub(crate) settings: Mutex<Settings>,
    pub(crate) recorder: Mutex<Option<RecorderHandle>>,
    pub(crate) monitor: Mutex<Option<MonitorHandle>>,
    pub(crate) jobs: mpsc::Sender<Job>,
    /// Mirrors the global-hotkey dictation state for the overlay window.
    pub(crate) quick: Mutex<quick::QuickStatus>,
    /// Window that had focus when quick dictation started.
    pub(crate) quick_target: Mutex<Option<isize>>,
}

impl AppState {
    fn models_dir(&self) -> PathBuf {
        self.data_dir.join("models")
    }

    fn recordings_dir(&self) -> PathBuf {
        self.data_dir.join("recordings")
    }

    pub(crate) fn settings(&self) -> Result<Settings, String> {
        self.settings.lock().map(|s| s.clone()).map_err(|_| "err/state".to_string())
    }
}

fn now_stamp() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
        .to_string()
}

#[tauri::command]
fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        models_dir: state.models_dir().display().to_string(),
        recordings_dir: state.recordings_dir().display().to_string(),
        history_dir: history::dir(&state.data_dir).display().to_string(),
        data_dir: state.data_dir.display().to_string(),
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings().unwrap_or_default()
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, String> {
    // Never trust the webview with ranges: clamp before anything reads them.
    let mut next = settings;
    settings::sanitize(&mut next);
    let previous = state.settings().unwrap_or_default();
    if previous.hotkey.trim() != next.hotkey.trim()
        || previous.undo_hotkey.trim() != next.undo_hotkey.trim()
    {
        // Fails loudly (and restores the old pair) if the combination is taken.
        quick::apply_shortcuts(&app, &next)?;
    }
    if let Ok(mut current) = state.settings.lock() {
        *current = next.clone();
    }
    settings::save(&state.data_dir, &next)?;
    Ok(next)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickReport {
    state: String,
    text: String,
    error: Option<String>,
    level: f32,
    elapsed: f32,
    hotkey: String,
    mode: String,
    auto_stop: bool,
    live: bool,
    live_idle: u32,
}

#[tauri::command]
fn quick_state(state: State<'_, AppState>) -> QuickReport {
    let status = quick::status(&state);
    let recorder = state.recorder.lock().ok();
    let level = recorder
        .as_ref()
        .and_then(|slot| slot.as_ref().map(|handle| handle.level()))
        .unwrap_or(0.0);
    let elapsed = recorder
        .as_ref()
        .and_then(|slot| slot.as_ref().map(|handle| handle.elapsed()))
        .unwrap_or(0.0);
    let settings = state.settings().unwrap_or_default();
    QuickReport {
        state: status.state,
        text: status.text,
        error: status.error,
        level,
        elapsed,
        hotkey: settings.hotkey,
        mode: settings.dictation,
        auto_stop: settings.auto_stop,
        live: settings.live,
        live_idle: settings.live_idle,
    }
}

#[tauri::command]
fn quick_dictate(app: AppHandle) {
    quick::toggle(app);
}

#[tauri::command]
fn catalog(state: State<'_, AppState>) -> Catalog {
    let models = state.models_dir();
    let packs = catalog::PACKS
        .iter()
        .map(|pack| PackInfo {
            id: pack.id.to_string(),
            file: pack.file.to_string(),
            langs: pack.langs.iter().map(|l| (*l).to_string()).collect(),
            bytes: pack.bytes,
            installed: models.join(format!("{}.tzf", pack.id)).exists(),
            recommended: pack.id == catalog::RECOMMENDED,
        })
        .collect();
    Catalog {
        packs,
        components: Components {
            vad: models.join(download::VAD_OUT).exists(),
            para: models.join(download::PARA_OUT).exists(),
        },
        models_dir: models.display().to_string(),
    }
}

#[tauri::command]
async fn download_pack(app: AppHandle, state: State<'_, AppState>, pack_id: String) -> Result<(), String> {
    let dir = state.models_dir();
    tauri::async_runtime::spawn_blocking(move || download::install(&app, &dir, &pack_id))
        .await
        .map_err(|e| format!("err/worker: {e}"))?
}

#[tauri::command]
async fn download_components(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.models_dir();
    tauri::async_runtime::spawn_blocking(move || download::install_components(&app, &dir))
        .await
        .map_err(|e| format!("err/worker: {e}"))?
}

#[tauri::command]
fn delete_pack(state: State<'_, AppState>, pack_id: String) -> Result<(), String> {
    if catalog::find(&pack_id).is_none() {
        return Err(format!("err/unknown_pack: {pack_id}"));
    }
    let path = state.models_dir().join(format!("{pack_id}.tzf"));
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("err/disk: {e}"))?;
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Inputs {
    devices: Vec<String>,
    default: Option<String>,
}

#[tauri::command]
async fn list_inputs() -> Result<Inputs, String> {
    tauri::async_runtime::spawn_blocking(|| Inputs { devices: audio::inputs(), default: audio::default_input() })
        .await
        .map_err(|e| format!("err/mic: {e}"))
}

#[tauri::command]
async fn start_monitor(state: State<'_, AppState>, device: Option<String>, gain: Option<f32>) -> Result<(), String> {
    let settings = state.settings()?;
    let device = device.filter(|d| !d.trim().is_empty()).or_else(|| {
        if settings.mic_device.trim().is_empty() {
            None
        } else {
            Some(settings.mic_device.clone())
        }
    });
    let gain = gain.unwrap_or(settings.mic_gain);
    let handle = tauri::async_runtime::spawn_blocking(move || audio::start_monitor(device, gain))
        .await
        .map_err(|e| format!("err/mic: {e}"))??;
    let previous = {
        let mut slot = state.monitor.lock().map_err(|_| "err/state".to_string())?;
        slot.replace(handle)
    };
    if let Some(previous) = previous {
        previous.stop();
    }
    Ok(())
}

#[tauri::command]
fn stop_monitor(state: State<'_, AppState>) -> Result<(), String> {
    let handle = {
        let mut slot = state.monitor.lock().map_err(|_| "err/state".to_string())?;
        slot.take()
    };
    if let Some(handle) = handle {
        handle.stop();
    }
    Ok(())
}

#[tauri::command]
fn monitor_level(state: State<'_, AppState>) -> f32 {
    state
        .monitor
        .lock()
        .ok()
        .and_then(|slot| slot.as_ref().map(|handle| handle.level()))
        .unwrap_or(0.0)
}

#[tauri::command]
async fn start_recording(state: State<'_, AppState>) -> Result<(), String> {
    let already = state
        .recorder
        .lock()
        .map(|slot| slot.is_some())
        .unwrap_or(false);
    if already {
        return Err("err/already_recording".to_string());
    }
    if quick::is_active() {
        // A live/hotkey session owns the device; finishing it wins.
        return Err("err/quick_active".to_string());
    }
    let settings = state.settings()?;
    let device = if settings.mic_device.trim().is_empty() { None } else { Some(settings.mic_device.clone()) };
    let gain = settings.mic_gain;
    let handle = tauri::async_runtime::spawn_blocking(move || audio::start(device, gain))
        .await
        .map_err(|e| format!("err/mic: {e}"))??;
    if let Ok(mut slot) = state.recorder.lock() {
        *slot = Some(handle);
    }
    Ok(())
}

#[tauri::command]
async fn stop_recording(app: AppHandle, state: State<'_, AppState>) -> Result<Transcript, String> {
    let handle = {
        let mut slot = state.recorder.lock().map_err(|_| "err/state".to_string())?;
        slot.take()
    };
    let handle = handle.ok_or_else(|| "err/not_recording".to_string())?;

    let pcm = tauri::async_runtime::spawn_blocking(move || handle.finish())
        .await
        .map_err(|e| format!("err/mic: {e}"))??;

    let settings = state.settings()?;
    // Translation runs on whisper and needs the audio, which the recognizer eats.
    let translate_with = if settings.translate {
        mt::active(&state.models_dir(), &settings.translate_model)
    } else {
        None
    };
    // Keep a copy for the history entry (and for translation).
    let keep_audio = (settings.keep_audio || translate_with.is_some()) && !pcm.is_empty();
    let audio_copy = if keep_audio { Some(pcm.clone()) } else { None };

    let (reply, answer) = tokio::sync::oneshot::channel();
    state
        .jobs
        .send(Job {
            app,
            pack: settings.pack.clone(),
            lang: settings.lang.clone(),
            beam: settings.beam,
            threads: settings.threads,
            pcm,
            reply,
        })
        .map_err(|_| "err/worker".to_string())?;

    let mut transcript = answer.await.map_err(|_| "err/worker".to_string())??;
    match translate_with.as_deref() {
        Some(model) => {
            let audio = audio_copy.as_deref().unwrap_or_default();
            match mt::translate(&state.models_dir(), model, audio, &settings.lang, settings.threads) {
                Ok(text) if !text.trim().is_empty() => {
                    transcript.text = text.trim().to_string();
                    transcript.lang = format!("{}\u{2192}en", settings.lang);
                }
                // Translation failed: keep the recognizer's text rather than nothing.
                _ => transcript.text = text::apply(&transcript.text, &settings),
            }
        }
        // Spoken punctuation + personal dictionary, same as quick dictation.
        None => transcript.text = text::apply(&transcript.text, &settings),
    }

    // History off: fall back to the plain recordings folder so `keepAudio` still works.
    if !settings.history {
        if let Some(pcm) = audio_copy.as_deref() {
            let path = state.recordings_dir().join(format!("vox-{}.wav", now_stamp()));
            if let Err(e) = audio::write_wav(&path, pcm, audio::TARGET_RATE) {
                eprintln!("[vox] could not save the recording: {e}");
            }
        }
    }

    if settings.history && !transcript.text.trim().is_empty() {
        let entry = history::Entry {
            id: history::new_id(),
            created_at: history::now_millis(),
            text: transcript.text.clone(),
            lang: transcript.lang.clone(),
            pack: settings.pack.clone(),
            duration: transcript.duration,
            ms: transcript.ms,
            source: "app".to_string(),
            has_audio: false,
            size: 0,
            audio_path: None,
        };
        let dir = history::dir(&state.data_dir);
        if let Err(e) = history::save(&dir, entry, audio_copy.as_deref()) {
            eprintln!("[vox] history: {e}");
        }
        history::prune(&dir, settings.history_max as usize);
    }

    Ok(transcript)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MtModel {
    id: String,
    installed: bool,
    bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TranslateReport {
    model: String,
    models: Vec<MtModel>,
}

#[tauri::command]
fn translate_state(state: State<'_, AppState>) -> TranslateReport {
    let settings = state.settings().unwrap_or_default();
    let dir = state.models_dir();
    let models = catalog::MT
        .iter()
        .map(|def| {
            let bytes = mt::path(&dir, def.id)
                .ok()
                .and_then(|path| std::fs::metadata(path).ok())
                .map(|meta| meta.len())
                .unwrap_or(0);
            MtModel { id: def.id.to_string(), installed: bytes > 0, bytes }
        })
        .collect();
    TranslateReport { model: settings.translate_model, models }
}

#[tauri::command]
async fn download_translate(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let dir = state.models_dir();
    tauri::async_runtime::spawn_blocking(move || download::install_mt(&app, &dir, &id))
        .await
        .map_err(|e| format!("err/worker: {e}"))?
}

#[tauri::command]
fn delete_translate(state: State<'_, AppState>, id: String) -> Result<(), String> {
    // Only catalogue models have a path, so a stray id can never delete a file.
    let path = mt::path(&state.models_dir(), &id)?;
    // whisper keeps the weights mapped: drop the context first, or Windows
    // refuses to delete the file while it is still open.
    mt::forget();
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("err/disk: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn cancel_recording(state: State<'_, AppState>) -> Result<(), String> {
    let handle = {
        let mut slot = state.recorder.lock().map_err(|_| "err/state".to_string())?;
        slot.take()
    };
    if let Some(handle) = handle {
        handle.discard();
    }
    Ok(())
}

#[tauri::command]
fn recording_level(state: State<'_, AppState>) -> f32 {
    state
        .recorder
        .lock()
        .ok()
        .and_then(|slot| slot.as_ref().map(|handle| handle.level()))
        .unwrap_or(0.0)
}

#[tauri::command]
fn recording_elapsed(state: State<'_, AppState>) -> f32 {
    state
        .recorder
        .lock()
        .ok()
        .and_then(|slot| slot.as_ref().map(|handle| handle.elapsed()))
        .unwrap_or(0.0)
}

#[tauri::command]
fn is_recording(state: State<'_, AppState>) -> bool {
    state.recorder.lock().map(|slot| slot.is_some()).unwrap_or(false)
}

#[tauri::command]
fn save_text(state: State<'_, AppState>, text: String) -> Result<String, String> {
    let dir = state.data_dir.join("exports");
    std::fs::create_dir_all(&dir).map_err(|e| format!("err/disk: {e}"))?;
    let path = dir.join(format!("vox-{}.txt", now_stamp()));
    std::fs::write(&path, text).map_err(|e| format!("err/disk: {e}"))?;
    Ok(path.display().to_string())
}

#[tauri::command]
fn history_list(state: State<'_, AppState>) -> Vec<history::Entry> {
    history::list(&history::dir(&state.data_dir))
}

#[tauri::command]
fn history_delete(state: State<'_, AppState>, id: String) -> Result<(), String> {
    history::delete(&history::dir(&state.data_dir), &id)
}

#[tauri::command]
fn history_clear(state: State<'_, AppState>) -> Result<usize, String> {
    history::clear(&history::dir(&state.data_dir))
}

#[tauri::command]
fn history_open(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = history::dir(&state.data_dir);
    let entry = history::list(&dir)
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| "err/not_found".to_string())?;
    let Some(path) = entry.audio_path else {
        return Err("err/no_audio".to_string());
    };
    app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
}

/// Re-run one archived clip through the current pack and rewrite its text.
#[tauri::command]
async fn history_replay(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<history::Entry, String> {
    let dir = history::dir(&state.data_dir);
    let entry = history::list(&dir)
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| "err/not_found".to_string())?;
    let path = entry.audio_path.clone().ok_or_else(|| "err/no_audio".to_string())?;
    let pcm = history::read_wav(std::path::Path::new(&path))?;
    if pcm.is_empty() {
        return Err("err/no_audio".to_string());
    }
    let settings = state.settings()?;
    let (reply, answer) = tokio::sync::oneshot::channel();
    state
        .jobs
        .send(Job {
            app,
            pack: settings.pack.clone(),
            lang: settings.lang.clone(),
            beam: settings.beam,
            threads: settings.threads,
            pcm,
            reply,
        })
        .map_err(|_| "err/worker".to_string())?;
    let transcript = answer.await.map_err(|_| "err/worker".to_string())??;
    let text = text::apply(&transcript.text, &settings);
    if text.trim().is_empty() {
        return Err("err/empty".to_string());
    }
    history::update_text(&dir, &id, &text, &transcript.lang, &settings.pack)
}

/// Write every transcript to a Markdown file and return its path.
#[tauri::command]
fn history_export(state: State<'_, AppState>) -> Result<String, String> {
    let dir = history::dir(&state.data_dir);
    history::export(&dir, &history::stamp()).map(|path| path.display().to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MicReport {
    /// Quietest frames, 0..1 — how much hiss the microphone adds on its own.
    noise: f32,
    /// Loudest sample in the test.
    peak: f32,
    /// Gain we would set, rounded to 0.1.
    gain: f32,
    /// True when the input hit the ceiling: lower the gain or move back.
    clipping: bool,
    seconds: f32,
}

/// Listen for a few seconds and tell the user how their microphone really sounds.
#[tauri::command]
async fn calibrate_mic(state: State<'_, AppState>) -> Result<MicReport, String> {
    if quick::is_active() {
        return Err("err/quick_active".to_string());
    }
    if state.recorder.lock().map(|slot| slot.is_some()).unwrap_or(false) {
        return Err("err/already_recording".to_string());
    }
    let settings = state.settings()?;
    let device = if settings.mic_device.trim().is_empty() {
        None
    } else {
        Some(settings.mic_device.clone())
    };
    let gain = settings.mic_gain;
    let handle = tauri::async_runtime::spawn_blocking(move || audio::start(device, gain))
        .await
        .map_err(|e| format!("err/mic: {e}"))??;
    tokio::time::sleep(std::time::Duration::from_millis(3_500)).await;
    let pcm = tauri::async_runtime::spawn_blocking(move || handle.finish())
        .await
        .map_err(|e| format!("err/mic: {e}"))??;

    if pcm.is_empty() {
        return Err("err/mic_empty".to_string());
    }
    let peak = pcm.iter().fold(0.0f32, |loudest, sample| loudest.max(sample.abs()));
    // 20 ms frames: the quiet third of them is the noise floor.
    let frame = (audio::TARGET_RATE / 50) as usize;
    let mut frames: Vec<f32> = pcm
        .chunks(frame.max(1))
        .filter(|chunk| !chunk.is_empty())
        .map(|chunk| (chunk.iter().map(|s| s * s).sum::<f32>() / chunk.len() as f32).sqrt())
        .collect();
    frames.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let noise = if frames.is_empty() {
        0.0
    } else {
        frames[(frames.len() / 5).min(frames.len() - 1)]
    };
    let clipping = peak >= 0.985;
    let mut suggestion = (0.7 / peak.max(0.02)).clamp(0.5, 3.0);
    if clipping {
        suggestion = suggestion.min(0.8);
    }
    let suggestion = (suggestion * 10.0).round() / 10.0;
    Ok(MicReport {
        noise,
        peak,
        gain: suggestion,
        clipping,
        seconds: pcm.len() as f32 / audio::TARGET_RATE as f32,
    })
}

#[tauri::command]
fn copy_text(text: String) -> Result<(), String> {
    if paste::write_text(&text) {
        Ok(())
    } else {
        Err("err/clipboard".to_string())
    }
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|e| e.to_string())
    } else {
        manager.disable().map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn autostart_enabled(app: AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn refresh_icons() -> Result<(), String> {
    shell::refresh_icon_cache();
    Ok(())
}

#[tauri::command]
fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::TrayIconBuilder;

    let open = MenuItem::with_id(app, "open", "Open Vox", true, None::<&str>)?;
    let dictate = MenuItem::with_id(app, "dictate", "Quick dictation", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Vox", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &dictate, &quit])?;

    let mut builder = TrayIconBuilder::with_id("vox")
        .tooltip("Vox — press the shortcut to dictate")
        .menu(&menu);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            "dictate" => quick::toggle(app.clone()),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    let pressed = event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed;
                    // The undo shortcut never starts a take: it only presses backspace.
                    if pressed && quick::is_undo_shortcut(app, shortcut) {
                        quick::undo_typed(app);
                        return;
                    }
                    quick::on_hotkey(app, pressed);
                })
                .build(),
        )
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let models_dir = data_dir.join("models");
            std::fs::create_dir_all(&models_dir)?;
            std::fs::create_dir_all(data_dir.join("recordings"))?;
            std::fs::create_dir_all(data_dir.join("exports"))?;

            // Windows keeps showing the previous icon until the shell cache is dropped:
            // do it once on the first launch of every new version.
            let marker = data_dir.join("icon-cache-version");
            let current = app.package_info().version.to_string();
            let seen = std::fs::read_to_string(&marker).unwrap_or_default();
            if seen.trim() != current {
                shell::refresh_icon_cache();
                let _ = std::fs::write(&marker, &current);
            }

            let mut loaded = settings::load(&data_dir);
            if catalog::find(&loaded.pack).is_none() {
                loaded.pack = catalog::RECOMMENDED.to_string();
                loaded.lang = "en".to_string();
                let _ = settings::save(&data_dir, &loaded);
            }

            let (jobs, queue) = mpsc::channel::<Job>();
            worker::spawn(models_dir, queue);

            // apply_shortcuts needs the settings after the state owns them.
            let startup = loaded.clone();
            app.manage(AppState {
                data_dir,
                settings: Mutex::new(loaded),
                recorder: Mutex::new(None),
                monitor: Mutex::new(None),
                jobs,
                quick: Mutex::new(quick::QuickStatus::idle()),
                quick_target: Mutex::new(None),
            });

            if let Err(e) = quick::apply_shortcuts(app.handle(), &startup) {
                eprintln!("[vox] {e}");
            }
            if let Some(overlay) = app.get_webview_window("overlay") {
                let _ = overlay.set_ignore_cursor_events(false);
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = overlay.hwnd() {
                    shell::round_corners(hwnd.0 as isize);
                }
            }
            if let Some(main) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = main.hwnd() {
                    shell::round_corners(hwnd.0 as isize);
                }
                // Started by the Windows login item: stay in the tray.
                let launched_hidden = std::env::args().any(|arg| arg == "--minimized");
                if launched_hidden {
                    let _ = main.hide();
                }
            }
            build_tray(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            get_settings,
            save_settings,
            catalog,
            list_inputs,
            start_monitor,
            stop_monitor,
            monitor_level,
            download_pack,
            download_components,
            delete_pack,
            start_recording,
            stop_recording,
            cancel_recording,
            recording_level,
            recording_elapsed,
            is_recording,
            save_text,
            refresh_icons,
            open_path,
            history_replay,
            history_export,
            calibrate_mic,
            translate_state,
            download_translate,
            delete_translate,
            history_list,
            history_delete,
            history_clear,
            history_open,
            copy_text,
            quick_state,
            quick_dictate,
            set_autostart,
            autostart_enabled
        ])
        .on_window_event(|window, event| {
            // Keep Vox listening for the dictation shortcut when the window is closed.
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Vox");
}
