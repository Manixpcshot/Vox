use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Interface language: "en" or "fa".
    pub ui_lang: String,
    /// Visual theme: aurora | ember | mint | onyx | porcelain.
    pub theme: String,
    /// Active model pack id, e.g. "en-fa".
    pub pack: String,
    /// Language code used for transcription, one of the pack's languages.
    pub lang: String,
    /// Beam width of the full-context pass.
    pub beam: usize,
    /// CPU threads for the recognizer.
    pub threads: usize,
    /// Microphone device name; empty means the system default.
    pub mic_device: String,
    /// Input gain applied at capture time (1.0 = untouched).
    pub mic_gain: f32,
    /// Keep a .wav copy of every recording.
    pub keep_audio: bool,
    /// Check GitHub releases on startup.
    pub auto_update: bool,
    /// Global shortcut that starts/stops dictation from any app ("" disables it).
    pub hotkey: String,
    /// Global shortcut that deletes what the last dictation typed ("" disables it).
    pub undo_hotkey: String,
    /// Type the transcript into the window that had focus when dictation started.
    pub auto_paste: bool,
    /// False only until the welcome flow has been completed once.
    pub onboarded: bool,
    /// Global shortcut behaviour: "toggle" (press twice) or "hold" (hold to talk).
    pub dictation: String,
    /// Stop automatically once the speaker goes quiet.
    pub auto_stop: bool,
    /// How much silence ends a take, in milliseconds.
    pub silence_ms: u32,
    /// Turn spoken words like "comma" into real punctuation.
    pub voice_punct: bool,
    /// Soft chime when a take starts and ends.
    pub cues: bool,
    /// Personal dictionary applied to every transcript.
    pub dictionary: Vec<Replace>,
    /// Keep a searchable history of transcripts and clips.
    pub history: bool,
    /// Oldest records are pruned beyond this count.
    pub history_max: u32,
    /// Live mode: one press opens a session that types every phrase as it is
    /// spoken, so the shortcut never has to be pressed again mid-thought.
    pub live: bool,
    /// Silence that closes a phrase in live mode, in milliseconds.
    pub live_pause: u32,
    /// A live session closes itself after this many seconds without speech.
    pub live_idle: u32,
    /// Type each live phrase as it lands (off: only the overlay shows it).
    pub live_type: bool,
    /// Translate every phrase into English with the offline whisper model, and
    /// type only the translation.
    pub translate: bool,
    /// Which translation model to use (see `catalog::MT`).
    pub translate_model: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Replace {
    pub from: String,
    pub to: String,
}

/// Shortcut used until the user picks their own.
pub fn default_hotkey() -> String {
    "Ctrl+Alt+Space".to_string()
}

/// Undo shortcut: takes back exactly what the last dictation typed.
pub fn default_undo_hotkey() -> &'static str {
    "Ctrl+Alt+KeyZ"
}

impl Default for Settings {
    fn default() -> Settings {
        let cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(2, 8);
        Settings {
            ui_lang: "en".to_string(),
            theme: "aurora".to_string(),
            pack: "en-fa".to_string(),
            lang: "en".to_string(),
            beam: 4,
            threads: cores,
            mic_device: String::new(),
            mic_gain: 1.0,
            keep_audio: true,
            auto_update: true,
            hotkey: default_hotkey(),
            undo_hotkey: default_undo_hotkey().to_string(),
            auto_paste: true,
            onboarded: false,
            dictation: "toggle".to_string(),
            auto_stop: true,
            silence_ms: 900,
            voice_punct: true,
            cues: true,
            dictionary: Vec::new(),
            history: true,
            history_max: 500,
            live: true,
            live_pause: 650,
            live_idle: 25,
            live_type: true,
            translate: false,
            translate_model: crate::catalog::MT_DEFAULT.to_string(),
        }
    }
}

pub fn load(data_dir: &Path) -> Settings {
    let path = data_dir.join("settings.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Settings::default();
    };
    let mut settings: Settings = serde_json::from_str(&raw).unwrap_or_default();
    // Anyone who already has a settings file is not a first-time user.
    if !raw.contains("\"onboarded\"") {
        settings.onboarded = true;
    }
    sanitize(&mut settings);
    settings
}

/// Force every field into a range the rest of the app can trust.
///
/// Runs on load *and* on every save: the webview is the only writer, but a stale
/// file, a rolled-back release or a bad patch must never reach the engines with
/// an impossible value (a zero pause, a pack that no longer exists, a translation
/// model that was deleted from the catalogue, …).
pub fn sanitize(settings: &mut Settings) {
    if settings.beam == 0 {
        settings.beam = 4;
    }
    settings.beam = settings.beam.clamp(1, 16);
    if settings.threads == 0 {
        settings.threads = Settings::default().threads;
    }
    settings.threads = settings.threads.clamp(1, 32);
    if !(0.25..=4.0).contains(&settings.mic_gain) {
        settings.mic_gain = 1.0;
    }
    if settings.ui_lang != "fa" {
        settings.ui_lang = "en".to_string();
    }
    if !matches!(
        settings.theme.as_str(),
        "aurora"
            | "ember"
            | "mint"
            | "onyx"
            | "noel"
            | "slate"
            | "glacier"
            | "plum"
            | "porcelain"
            | "parchment"
    ) {
        settings.theme = "aurora".to_string();
    }
    if settings.dictation != "hold" {
        settings.dictation = "toggle".to_string();
    }

    settings.silence_ms = settings.silence_ms.clamp(300, 4000);
    settings.history_max = settings.history_max.clamp(20, 5000);
    settings.live_pause = settings.live_pause.clamp(250, 2000);
    settings.live_idle = settings.live_idle.clamp(5, 180);

    if settings.dictionary.len() > 200 {
        settings.dictionary.truncate(200);
    }
    for rule in &mut settings.dictionary {
        rule.from = rule.from.trim().chars().take(64).collect();
        rule.to = rule.to.chars().take(64).collect();
    }
    settings.dictionary.retain(|rule| !rule.from.is_empty());

    settings.hotkey = settings.hotkey.trim().chars().take(64).collect();
    if settings.hotkey.is_empty() {
        settings.hotkey = default_hotkey();
    }
    settings.undo_hotkey = settings.undo_hotkey.trim().chars().take(64).collect();

    // The language has to belong to the installed pack, or the recognizer fails
    // on the next take with an error the user cannot act on.
    let pack = crate::catalog::find(&settings.pack)
        .map(|def| def.id)
        .unwrap_or(crate::catalog::RECOMMENDED);
    settings.pack = pack.to_string();
    let langs = crate::catalog::find(&settings.pack).map(|def| def.langs).unwrap_or(&["en"]);
    if !langs.contains(&settings.lang.as_str()) {
        settings.lang = langs.first().copied().unwrap_or("en").to_string();
    }

    if crate::catalog::mt_find(&settings.translate_model).is_none() {
        settings.translate_model = crate::catalog::MT_DEFAULT.to_string();
    }
}

pub fn save(data_dir: &Path, settings: &Settings) -> Result<(), String> {
    let path = data_dir.join("settings.json");
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("err/settings: {e}"))
}
