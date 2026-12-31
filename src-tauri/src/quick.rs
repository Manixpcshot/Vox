//! Global-hotkey dictation.
//!
//! One shortcut — set by the user, `Ctrl+Alt+Space` by default — works from any
//! application: press to start, speak, press again. The clip goes through the
//! same recognizer thread the main window uses, then the transcript is typed
//! into the window that had focus when dictation started.
//!
//! The whole flow lives in Rust so it keeps working while the main window is
//! minimised or hidden in the tray; the overlay window only mirrors the state.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::audio;
use crate::history;
use crate::mt;
use crate::paste;
use crate::shell;
use crate::text;
use crate::worker::Job;
use crate::settings::Settings;
use crate::AppState;

/// Stop by itself instead of recording forever if the shortcut is forgotten.
const MAX_SECONDS: f32 = 90.0;
const MIN_SECONDS: f32 = 0.35;
/// Peak above which we call the input "voice" for the auto-stop watcher.
const VOICE_FLOOR: f32 = 0.012;
/// Live mode: hard cap on one phrase, so a monologue still reaches the screen.
const MAX_PHRASE: f32 = 9.0;
/// Live mode: a session never runs longer than this, whatever happens.
const MAX_LIVE_SECONDS: u64 = 600;
/// Audio below this magnitude is treated as silence and trimmed from a phrase.
const SILENCE: f32 = 0.006;

static ACTIVE: AtomicBool = AtomicBool::new(false);
/// True between the press and the release of the shortcut key.
///
/// Windows repeats `WM_HOTKEY` while a registered hot key is held down, so
/// without this latch a normal press-and-talk would toggle the take off again a
/// few hundred milliseconds later — the "it cuts me off when I start speaking"
/// bug. Only the first edge of a physical press is honoured.
static HELD: AtomicBool = AtomicBool::new(false);
/// Set while a clip is being transcribed and pasted, so a second press can't
/// start an overlapping cycle.
static BUSY: AtomicBool = AtomicBool::new(false);
/// True while the running session is a live one.
///
/// `finish()` must decide from the session itself, not from the current settings:
/// toggling live off mid-session used to make the stop path transcribe the whole
/// session a second time and paste it twice.
static LIVE_SESSION: AtomicBool = AtomicBool::new(false);

/// The window we last typed into, how many characters went in, and when.
///
/// Dictation undo needs exactly this: a count of characters to remove and the
/// window that owns them. Undoing in any other window would delete the user's own
/// text, so the handle is part of the record and checked before anything happens.
struct Typed {
    window: isize,
    chars: usize,
    at: std::time::Instant,
}

static LAST_TYPED: Mutex<Option<Typed>> = Mutex::new(None);
/// How long an undo stays available.
const UNDO_WINDOW: Duration = Duration::from_secs(120);

/// Remember what we just put on screen, merging consecutive phrases of one
/// session so a single undo takes back the whole dictation, not one phrase.
fn remember_typed(text: &str) {
    let chars = text.chars().count();
    if chars == 0 {
        return;
    }
    let window = paste::foreground();
    if let Ok(mut slot) = LAST_TYPED.lock() {
        let merge = slot
            .as_ref()
            .map(|previous| previous.window == window && previous.at.elapsed() < UNDO_WINDOW)
            .unwrap_or(false);
        let total = if merge {
            slot.as_ref().map(|previous| previous.chars).unwrap_or(0) + chars
        } else {
            chars
        };
        *slot = Some(Typed { window, chars: total, at: std::time::Instant::now() });
    }
}

/// Delete what the last dictation typed. Silent no-op when the focus moved to
/// another window or the offer has expired — never touch text we do not own.
pub fn undo_typed(app: &AppHandle) {
    let Some(entry) = LAST_TYPED.lock().ok().and_then(|mut slot| slot.take()) else {
        return;
    };
    if entry.at.elapsed() > UNDO_WINDOW || paste::foreground() != entry.window {
        return;
    }
    paste::backspace(entry.chars);
    if let Some(state) = app.try_state::<AppState>() {
        if state.settings().map(|settings| settings.cues).unwrap_or(false) {
            shell::beep(true);
        }
    }
}

/// Is this the undo shortcut (as opposed to the dictation one)?
pub fn is_undo_shortcut(app: &AppHandle, shortcut: &Shortcut) -> bool {
    let Some(state) = app.try_state::<AppState>() else {
        return false;
    };
    let Ok(settings) = state.settings() else {
        return false;
    };
    let spec = settings.undo_hotkey.trim();
    if spec.is_empty() {
        return false;
    }
    match spec.parse::<Shortcut>() {
        // Compare the parts, not the id: every registered shortcut carries its own.
        Ok(parsed) => parsed.mods == shortcut.mods && parsed.key == shortcut.key,
        Err(_) => false,
    }
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickStatus {
    /// idle | recording | thinking | pasted | copied | empty | error
    pub state: String,
    pub text: String,
    pub error: Option<String>,
}

impl QuickStatus {
    pub fn idle() -> QuickStatus {
        QuickStatus {
            state: "idle".to_string(),
            text: String::new(),
            error: None,
        }
    }
}

pub fn is_active() -> bool {
    ACTIVE.load(Ordering::SeqCst)
}

pub fn status(state: &AppState) -> QuickStatus {
    state
        .quick
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| QuickStatus::idle())
}

fn set_status(app: &AppHandle, status: QuickStatus) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut slot) = state.quick.lock() {
            *slot = status;
        }
    }
}

fn set_state(app: &AppHandle, name: &str, text: &str, error: Option<String>) {
    set_status(
        app,
        QuickStatus {
            state: name.to_string(),
            text: text.to_string(),
            error,
        },
    );
}

/// Register `spec` as the dictation shortcut (`""` disables it).
///
/// Windows refuses combinations another app already reserved; in that case the
/// previous shortcut is put back so the user is never left without one.
pub fn apply_shortcuts(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    let previous = app
        .try_state::<AppState>()
        .and_then(|state| state.settings().ok())
        .unwrap_or_default();

    let _ = shortcuts.unregister_all();
    if let Err(e) = register_pair(app, settings) {
        // Leave the user with the shortcuts that worked a moment ago.
        let _ = shortcuts.unregister_all();
        if let Err(again) = register_pair(app, &previous) {
            eprintln!("[vox] could not restore the previous shortcuts: {again}");
        }
        return Err(e);
    }
    Ok(())
}

fn register_pair(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    let mut taken: Vec<Shortcut> = Vec::new();

    let dictation = settings.hotkey.trim();
    if !dictation.is_empty() {
        // Windows refuses combinations another app reserved: that is a real error.
        let shortcut: Shortcut = dictation.parse().map_err(|e| format!("err/hotkey: {e}"))?;
        shortcuts.register(shortcut).map_err(|e| format!("err/hotkey: {e}"))?;
        taken.push(shortcut);
    }

    let undo = settings.undo_hotkey.trim();
    if !undo.is_empty() && undo != dictation {
        if let Ok(shortcut) = undo.parse::<Shortcut>() {
            let clash = taken
                .iter()
                .any(|other| other.mods == shortcut.mods && other.key == shortcut.key);
            if !clash && shortcuts.register(shortcut).is_err() {
                // Undo is a convenience: never fail a settings save over it.
                eprintln!("[vox] undo shortcut {undo} is unavailable");
            }
        }
    }
    Ok(())
}

/// Called by the plugin for both edges of the shortcut.
///
/// In `toggle` mode the press flips recording on/off; in `hold` mode the press
/// starts a take and the release finishes it, so talking feels like a walkie-talkie.
pub fn on_hotkey(app: &AppHandle, pressed: bool) {
    if pressed {
        if HELD.swap(true, Ordering::SeqCst) {
            // Auto-repeat from the OS: same physical press, ignore it.
            return;
        }
    } else if !HELD.swap(false, Ordering::SeqCst) {
        // Release without a press we acted on.
        return;
    }

    let hold = app
        .try_state::<AppState>()
        .and_then(|state| state.settings().ok())
        // Live mode is press-once by definition, so it overrides hold-to-talk —
        // including a session that was started as live and has just been switched off.
        .map(|settings| {
            settings.dictation == "hold" && !settings.live && !LIVE_SESSION.load(Ordering::SeqCst)
        })
        .unwrap_or(false);

    if !hold {
        if pressed {
            toggle(app.clone());
        }
        return;
    }

    if pressed && !is_active() {
        let app = app.clone();
        std::thread::spawn(move || begin(app));
    } else if !pressed && is_active() {
        let app = app.clone();
        std::thread::spawn(move || finish(app));
    }
}

pub fn toggle(app: AppHandle) {
    // Belt and braces against two near-simultaneous triggers (tray menu, command,
    // hotkey): a toggle inside this window is almost certainly a duplicate.
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let previous = LAST.swap(now, Ordering::SeqCst);
    if now.saturating_sub(previous) < 250 {
        return;
    }

    if is_active() {
        std::thread::spawn(move || finish(app));
    } else {
        std::thread::spawn(move || begin(app));
    }
}

fn begin(app: AppHandle) {
    if BUSY.load(Ordering::SeqCst) {
        return;
    }
    let state = match app.try_state::<AppState>() {
        Some(state) => state,
        None => return,
    };
    if state.recorder.lock().map(|slot| slot.is_some()).unwrap_or(true) {
        // The main window is already recording — don't fight over the device.
        return;
    }
    let settings = match state.settings() {
        Ok(settings) => settings,
        Err(e) => {
            set_state(&app, "error", "", Some(e));
            return;
        }
    };
    let device = if settings.mic_device.trim().is_empty() {
        None
    } else {
        Some(settings.mic_device.clone())
    };
    let handle = match audio::start(device, settings.mic_gain) {
        Ok(handle) => handle,
        Err(e) => {
            set_state(&app, "error", "", Some(e));
            return;
        }
    };
    if let Ok(mut slot) = state.recorder.lock() {
        *slot = Some(handle);
    }
    if let Ok(mut target) = state.quick_target.lock() {
        *target = Some(paste::foreground());
    }
    ACTIVE.store(true, Ordering::SeqCst);
    LIVE_SESSION.store(settings.live, Ordering::SeqCst);
    set_state(&app, "recording", "", None);
    show_overlay(&app, true);
    if settings.cues {
        shell::beep(false);
    }
    if settings.live {
        live(&app);
    } else {
        watch(&app);
    }
}

/// Watches a live take: ends it after a pause in speech, or at the hard cap.
fn watch(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        let mut last_voice: Option<std::time::Instant> = None;
        loop {
            std::thread::sleep(Duration::from_millis(90));
            if !is_active() {
                return;
            }
            let Some(state) = app.try_state::<AppState>() else {
                return;
            };
            let level = state
                .recorder
                .lock()
                .ok()
                .and_then(|slot| slot.as_ref().map(|handle| handle.level()))
                .unwrap_or(0.0);
            let settings: Settings = state.settings().unwrap_or_default();
            drop(state);

            if level > VOICE_FLOOR {
                last_voice = Some(std::time::Instant::now());
            }
            let quiet_for = last_voice.map(|at| at.elapsed());
            let pause = Duration::from_millis(settings.silence_ms as u64);

            let long_enough = started.elapsed() > Duration::from_millis(1200);
            if settings.auto_stop
                && long_enough
                && quiet_for.map(|quiet| quiet > pause).unwrap_or(false)
            {
                finish(app.clone());
                return;
            }
            if started.elapsed().as_secs_f32() > MAX_SECONDS {
                finish(app.clone());
                return;
            }
        }
    });
}

/// Live mode: one press, then phrase after phrase.
///
/// The recorder runs for the whole session and everything captured is drained
/// every ~110 ms, so a phrase can be recognised while the next one is already
/// being spoken. A phrase closes on a short pause (or at [`MAX_PHRASE`]) and is
/// typed straight into the window that has focus, which is what makes text show
/// up while the user keeps talking. Pressing the shortcut again closes it.
fn live(app: &AppHandle) {
    let app = app.clone();
    let Some(state) = app.try_state::<AppState>() else {
        ACTIVE.store(false, Ordering::SeqCst);
        LIVE_SESSION.store(false, Ordering::SeqCst);
        return;
    };
    let settings: Settings = state.settings().unwrap_or_default();
    drop(state);

    let pause = Duration::from_millis(settings.live_pause.max(200) as u64);
    let idle_for = Duration::from_secs(settings.live_idle.max(5) as u64);
    let started = std::time::Instant::now();

    let mut phrase: Vec<f32> = Vec::new();
    let mut session: Vec<f32> = Vec::new();
    let mut said = String::new();
    let mut last_voice = std::time::Instant::now();

    set_state(&app, "live", "", None);
    show_overlay(&app, true);

    loop {
        std::thread::sleep(Duration::from_millis(110));
        if !is_active() {
            break;
        }

        let (chunk, level) = {
            let Some(state) = app.try_state::<AppState>() else {
                break;
            };
            let Ok(slot) = state.recorder.lock() else {
                break;
            };
            let Some(handle) = slot.as_ref() else {
                break;
            };
            (handle.drain(), handle.level())
        };
        if level > VOICE_FLOOR {
            last_voice = std::time::Instant::now();
        }
        phrase.extend_from_slice(&chunk);
        session.extend_from_slice(&chunk);

        let seconds = phrase.len() as f32 / audio::TARGET_RATE as f32;
        let quiet = last_voice.elapsed();
        if seconds >= 0.45 && (quiet >= pause || seconds >= MAX_PHRASE) {
            say_phrase(&app, &settings, &phrase, &mut said);
            phrase.clear();
            // Give the next phrase its own pause budget instead of closing it
            // the moment a few samples arrive.
            last_voice = std::time::Instant::now();
        } else if seconds > 2.5 && quiet > Duration::from_secs(2) {
            // Long hush and nothing worth recognising: don't let it pile up.
            phrase.clear();
        }

        if last_voice.elapsed() > idle_for || started.elapsed().as_secs() > MAX_LIVE_SECONDS {
            break;
        }
    }

    // Close the session. Nothing more is recorded from here on, but the device
    // captured audio between the last drain and the stop — take it first, or the
    // last word of a sentence is always cut.
    ACTIVE.store(false, Ordering::SeqCst);
    LIVE_SESSION.store(false, Ordering::SeqCst);
    BUSY.store(true, Ordering::SeqCst);

    let Some(state) = app.try_state::<AppState>() else {
        BUSY.store(false, Ordering::SeqCst);
        return;
    };
    // (state is gone below only when the window is tearing down; flags are already cleared)
    let tail = state
        .recorder
        .lock()
        .ok()
        .and_then(|slot| slot.as_ref().map(|handle| handle.drain()))
        .unwrap_or_default();
    session.extend_from_slice(&tail);
    phrase.extend_from_slice(&tail);
    // Hand the device back before transcribing: it can take seconds, and other
    // apps should not be locked out of the microphone while we think.
    let handle = state.recorder.lock().ok().and_then(|mut slot| slot.take());
    if let Some(handle) = handle {
        handle.discard();
    }
    if !phrase.is_empty() {
        say_phrase(&app, &settings, &phrase, &mut said);
    }

    let text = said.trim().to_string();
    if settings.history && !text.is_empty() {
        let entry = history::Entry {
            id: history::new_id(),
            created_at: history::now_millis(),
            text: text.clone(),
            lang: if settings.translate {
                format!("{}\u{2192}en", settings.lang)
            } else {
                settings.lang.clone()
            },
            pack: settings.pack.clone(),
            duration: session.len() as f32 / audio::TARGET_RATE as f32,
            ms: 0,
            source: "live".to_string(),
            has_audio: false,
            size: 0,
            audio_path: None,
        };
        let dir = history::dir(&state.data_dir);
        let clip = if settings.keep_audio { Some(session.as_slice()) } else { None };
        if let Err(e) = history::save(&dir, entry, clip) {
            eprintln!("[vox] history: {e}");
        }
        history::prune(&dir, settings.history_max as usize);
    }

    if text.is_empty() {
        set_state(&app, "empty", "", None);
    } else if settings.auto_paste && settings.live_type {
        // Every phrase was already typed as it landed.
        set_state(&app, "pasted", &text, None);
    } else if settings.auto_paste {
        // Collected mode: the whole session goes in at once, so say "pasted".
        let target = state.quick_target.lock().ok().and_then(|t| *t).unwrap_or(0);
        if target != 0 {
            paste::focus(target);
            std::thread::sleep(Duration::from_millis(40));
        }
        match paste::paste(&text) {
            Ok(()) => {
                remember_typed(&text);
                set_state(&app, "pasted", &text, None);
            }
            Err(e) => {
                paste::write_text(&text);
                set_state(&app, "copied", &text, Some(e));
            }
        }
    } else {
        paste::write_text(&text);
        set_state(&app, "copied", &text, None);
    }
    BUSY.store(false, Ordering::SeqCst);
    hide_soon(&app, 1400);
}

/// Recognise one live phrase and put it on screen.
fn say_phrase(app: &AppHandle, settings: &Settings, audio: &[f32], said: &mut String) {
    let Some(text) = transcribe_phrase(app, settings, audio, said.as_str()) else {
        return;
    };
    if !said.is_empty() {
        said.push(' ');
    }
    said.push_str(&text);
    set_state(app, "live", &tail(said, 150), None);
    if settings.auto_paste && settings.live_type {
        let piece = format!("{text} ");
        if paste::paste(&piece).is_err() {
            paste::type_text(&piece);
        }
        remember_typed(&piece);
    }
}

fn transcribe_phrase(
    app: &AppHandle,
    settings: &Settings,
    audio: &[f32],
    said: &str,
) -> Option<String> {
    let trimmed = trim_silence(audio);
    if trimmed.len() < audio::TARGET_RATE as usize / 2 {
        return None;
    }
    let state = app.try_state::<AppState>()?;

    // Translation is a different engine, so it replaces recognition entirely:
    // whisper listens in the spoken language and writes English.
    if settings.translate {
        if let Some(model) = mt::active(&state.models_dir(), &settings.translate_model) {
            set_state(app, "thinking", said, None);
            if let Ok(text) =
                mt::translate(&state.models_dir(), &model, trimmed, &settings.lang, settings.threads)
            {
                let text = text.trim().to_string();
                return if text.is_empty() { None } else { Some(text) };
            }
            eprintln!("[vox] translation failed, falling back to recognition");
        }
    }

    set_state(app, "thinking", said, None);
    let (reply, answer) = tokio::sync::oneshot::channel();
    let job = Job {
        app: app.clone(),
        pack: settings.pack.clone(),
        lang: settings.lang.clone(),
        beam: settings.beam,
        threads: settings.threads,
        pcm: trimmed.to_vec(),
        reply,
    };
    if state.jobs.send(job).is_err() {
        return None;
    }
    let transcript = tauri::async_runtime::block_on(answer).ok()?.ok()?;
    let text = text::apply(&transcript.text, settings);
    let text = text.trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

/// Drop the silent head and tail of a phrase so the recognizer isn't fed padding.
fn trim_silence(samples: &[f32]) -> &[f32] {
    let first = samples.iter().position(|s| s.abs() > SILENCE).unwrap_or(0);
    let last = samples
        .iter()
        .rposition(|s| s.abs() > SILENCE)
        .map(|index| index + 1)
        .unwrap_or(0);
    if last <= first {
        return &[];
    }
    &samples[first..last]
}

/// Last `max` characters of `text`, for the small overlay pill.
fn tail(text: &str, max: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max {
        return text.to_string();
    }
    chars[chars.len() - max..].iter().collect()
}

fn finish(app: AppHandle) {
    if BUSY.swap(true, Ordering::SeqCst) {
        return;
    }
    // If the key release was ever swallowed, don't leave the latch stuck.
    HELD.store(false, Ordering::SeqCst);

    if LIVE_SESSION.load(Ordering::SeqCst) {
        // Nothing to transcribe here: the live loop owns the audio. Clearing
        // ACTIVE tells it to flush the last phrase, write the history entry and
        // close the session — it re-arms BUSY while it does.
        ACTIVE.store(false, Ordering::SeqCst);
        BUSY.store(false, Ordering::SeqCst);
        return;
    }

    finish_inner(app);
    BUSY.store(false, Ordering::SeqCst);
}

fn finish_inner(app: AppHandle) {
    let state = match app.try_state::<AppState>() {
        Some(state) => state,
        None => return,
    };
    let handle = match state.recorder.lock() {
        Ok(mut slot) => slot.take(),
        Err(_) => None,
    };
    let Some(handle) = handle else {
        ACTIVE.store(false, Ordering::SeqCst);
        show_overlay(&app, false);
        return;
    };
    ACTIVE.store(false, Ordering::SeqCst);
    LIVE_SESSION.store(false, Ordering::SeqCst);
    let elapsed = handle.elapsed();
    set_state(&app, "thinking", "", None);
    if state.settings().map(|settings| settings.cues).unwrap_or(false) {
        shell::beep(true);
    }

    let pcm = match handle.finish() {
        Ok(pcm) => pcm,
        Err(e) => {
            set_state(&app, "error", "", Some(e));
            hide_soon(&app, 1600);
            return;
        }
    };
    if elapsed < MIN_SECONDS {
        set_state(&app, "empty", "", None);
        hide_soon(&app, 900);
        return;
    }

    let settings = match state.settings() {
        Ok(settings) => settings,
        Err(e) => {
            set_state(&app, "error", "", Some(e));
            hide_soon(&app, 1600);
            return;
        }
    };
    // Translation needs the audio after the recognizer would have eaten it.
    let translate_model = if settings.translate {
        mt::active(&state.models_dir(), &settings.translate_model)
    } else {
        None
    };
    let translating = translate_model.is_some();
    // Keep a copy for the history entry (and for translation).
    let audio_copy = if (settings.keep_audio || translating) && !pcm.is_empty() {
        Some(pcm.clone())
    } else {
        None
    };

    if let Some(model) = translate_model.as_deref() {
        match mt::translate(
            &state.models_dir(),
            model,
            &pcm,
            &settings.lang,
            settings.threads,
        ) {
            Ok(translated) => {
                let text = translated.trim().to_string();
                let lang = format!("{}\u{2192}en", settings.lang);
                deliver(&app, &state, &settings, text, lang, elapsed, 0, audio_copy.as_deref());
                return;
            }
            Err(e) => eprintln!("[vox] translation failed, falling back to recognition: {e}"),
        }
    }

    let (reply, answer) = tokio::sync::oneshot::channel();
    let job = Job {
        app: app.clone(),
        pack: settings.pack.clone(),
        lang: settings.lang.clone(),
        beam: settings.beam,
        threads: settings.threads,
        pcm,
        reply,
    };
    if state.jobs.send(job).is_err() {
        set_state(&app, "error", "", Some("err/worker".to_string()));
        hide_soon(&app, 1600);
        return;
    }
    let transcript = match tauri::async_runtime::block_on(answer) {
        Ok(Ok(transcript)) => transcript,
        Ok(Err(e)) => {
            set_state(&app, "error", "", Some(e));
            hide_soon(&app, 2000);
            return;
        }
        Err(_) => {
            set_state(&app, "error", "", Some("err/worker".to_string()));
            hide_soon(&app, 2000);
            return;
        }
    };

    let text = text::apply(&transcript.text, &settings);
    deliver(
        &app,
        &state,
        &settings,
        text,
        transcript.lang,
        transcript.duration,
        transcript.ms,
        audio_copy.as_deref(),
    );
}

/// Record, show and paste one finished take — shared by recognition and
/// translation so the two can never drift apart.
fn deliver(
    app: &AppHandle,
    state: &AppState,
    settings: &Settings,
    text: String,
    lang: String,
    duration: f32,
    ms: u64,
    audio: Option<&[f32]>,
) {
    if settings.history && !text.is_empty() {
        let dir = history::dir(&state.data_dir);
        let entry = history::Entry {
            id: history::new_id(),
            created_at: history::now_millis(),
            text: text.clone(),
            lang,
            pack: settings.pack.clone(),
            duration,
            ms,
            source: "hotkey".to_string(),
            has_audio: false,
            size: 0,
            audio_path: None,
        };
        if let Err(e) = history::save(&dir, entry, audio) {
            eprintln!("[vox] history: {e}");
        }
        history::prune(&dir, settings.history_max as usize);
    }
    if text.is_empty() {
        set_state(app, "empty", "", None);
        hide_soon(app, 900);
        return;
    }

    if settings.auto_paste {
        let target = state.quick_target.lock().ok().and_then(|t| *t).unwrap_or(0);
        if target != 0 {
            paste::focus(target);
            std::thread::sleep(Duration::from_millis(60));
        }
        match paste::paste(&text) {
            Ok(()) => {
                remember_typed(&text);
                set_state(app, "pasted", &text, None);
            }
            Err(e) => {
                paste::write_text(&text);
                set_state(app, "copied", &text, Some(e));
            }
        }
        hide_soon(app, 1100);
    } else {
        paste::write_text(&text);
        set_state(app, "copied", &text, None);
        hide_soon(app, 1800);
    }
}

fn hide_soon(app: &AppHandle, ms: u64) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(ms));
        if !is_active() {
            show_overlay(&app, false);
            set_status(&app, QuickStatus::idle());
        }
    });
}

fn show_overlay(app: &AppHandle, show: bool) {
    let Some(window) = app.get_webview_window("overlay") else {
        return;
    };
    if !show {
        let _ = window.hide();
        return;
    }
    if let Ok(Some(monitor)) = window.current_monitor() {
        let scale = monitor.scale_factor();
        let width = monitor.size().width as f64 / scale;
        let height = monitor.size().height as f64 / scale;
        let x = (width - 392.0) / 2.0;
        let y = height - 112.0 - 84.0;
        let _ = window.set_position(tauri::LogicalPosition::new(x.max(0.0), y.max(0.0)));
    }
    shell_no_activate(&window);
    let _ = window.show();
}

/// Keep the overlay out of the focus chain so the user keeps typing where they were.
#[cfg(target_os = "windows")]
fn shell_no_activate(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };
    if let Ok(hwnd) = window.hwnd() {
        let raw = hwnd.0;
        unsafe {
            let style = GetWindowLongPtrW(raw, GWL_EXSTYLE);
            SetWindowLongPtrW(
                raw,
                GWL_EXSTYLE,
                style | WS_EX_NOACTIVATE as isize | WS_EX_TOOLWINDOW as isize,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn shell_no_activate(_window: &tauri::WebviewWindow) {}
