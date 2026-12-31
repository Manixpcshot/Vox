//! Offline translation, on top of whisper.cpp.
//!
//! TinyASR is a speech-to-text engine for the language you speak; it has no
//! translation head. Whisper does have one: with the `translate` task it listens in
//! the source language and writes English. So live translation swaps the engine for
//! the duration of a phrase instead of chaining a second model behind the first.
//!
//! The context (which owns the loaded weights, ~60–190 MB) is cached for the whole
//! process and dropped whenever the chosen model changes, so a session loads it once.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

use crate::catalog;
use crate::download;

type Slot = Mutex<Option<(String, Arc<WhisperContext>)>>;

fn cache() -> &'static Slot {
    static CACHE: OnceLock<Slot> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

/// Where a catalogue model lives. Unknown ids have no path at all, so nothing can
/// be deleted or loaded by guessing a file name.
pub fn path(models_dir: &Path, id: &str) -> Result<PathBuf, String> {
    let def = catalog::mt_find(id).ok_or_else(|| format!("err/unknown_pack: {id}"))?;
    Ok(download::mt_dir(models_dir).join(def.file))
}

pub fn ready(models_dir: &Path, id: &str) -> bool {
    path(models_dir, id).map(|path| path.is_file()).unwrap_or(false)
}

/// The model that will actually be used: the chosen one when it is on disk,
/// otherwise any installed model. Translation must not dead-end just because the
/// selected file was deleted while another one is still there.
pub fn active(models_dir: &Path, selected: &str) -> Option<String> {
    if ready(models_dir, selected) {
        return Some(selected.to_string());
    }
    catalog::MT
        .iter()
        .find(|def| ready(models_dir, def.id))
        .map(|def| def.id.to_string())
}

/// Drop a cached context (used after the model file is deleted).
pub fn forget() {
    if let Ok(mut slot) = cache().lock() {
        *slot = None;
    }
}

/// Whisper only accepts its own language table; unknown codes fall back to
/// auto-detection rather than failing the take.
fn code(lang: &str) -> Option<&'static str> {
    const KNOWN: &[&str] = &[
        "en", "zh", "de", "es", "ru", "ko", "fr", "ja", "pt", "tr", "pl", "ca", "nl", "ar", "sv",
        "it", "id", "hi", "fi", "vi", "he", "uk", "el", "ms", "cs", "ro", "da", "hu", "ta", "no",
        "th", "ur", "hr", "bg", "lt", "la", "mi", "ml", "cy", "sk", "te", "fa", "lv", "bn", "sr",
        "az", "sl", "kn", "et", "mk", "br", "eu", "is", "hy", "ne", "mn", "bs", "kk", "sq", "sw",
        "gl", "mr", "pa", "si", "km", "sn", "yo", "so", "af", "oc", "ka", "be", "tg", "sd", "gu",
        "am", "yi", "lo", "uz", "fo", "ht", "ps", "tk", "nn", "mt", "sa", "lb", "my", "bo", "tl",
        "mg", "as", "tt", "haw", "ln", "ha", "ba", "jw", "su", "yue",
    ];
    let lang = lang.trim().to_ascii_lowercase();
    let base = lang.split(['-', '_']).next().unwrap_or("");
    KNOWN.iter().copied().find(|known| *known == base)
}

fn load(models_dir: &Path, id: &str, threads: usize) -> Result<Arc<WhisperContext>, String> {
    let path = path(models_dir, id)?;
    let key = path.display().to_string();
    if !path.is_file() {
        return Err("err/model_missing".to_string());
    }

    let mut slot = cache().lock().map_err(|_| "err/state".to_string())?;
    if let Some((current, ctx)) = slot.as_ref() {
        if current == &key {
            return Ok(Arc::clone(ctx));
        }
    }
    // Free the previous weights before loading new ones: these are big.
    *slot = None;

    let _ = threads;
    let ctx = match WhisperContext::new_with_params(&key, WhisperContextParameters::default()) {
        Ok(ctx) => Arc::new(ctx),
        Err(e) => {
            // A truncated download would otherwise look "installed" forever and
            // fail every phrase: drop it so the UI offers a fresh download.
            eprintln!("[vox] translation model unusable, removing it: {e}");
            let _ = std::fs::remove_file(&path);
            return Err(format!("err/model: {e}"));
        }
    };
    *slot = Some((key, Arc::clone(&ctx)));
    Ok(ctx)
}

/// Translate one phrase into English. `pcm` must be 16 kHz mono.
pub fn translate(
    models_dir: &Path,
    id: &str,
    pcm: &[f32],
    lang: &str,
    threads: usize,
) -> Result<String, String> {
    if pcm.len() < 1_600 {
        return Ok(String::new());
    }
    let ctx = load(models_dir, id, threads)?;
    let mut state = ctx.create_state().map_err(|e| format!("err/model: {e}"))?;

    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_translate(true);
    params.set_language(code(lang));
    params.set_n_threads(threads.clamp(1, 16) as i32);
    // Every phrase stands on its own: no carry-over from the previous one.
    params.set_no_context(true);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);

    state.full(params, pcm).map_err(|e| format!("err/asr: {e}"))?;

    let count = state.full_n_segments().map_err(|e| format!("err/asr: {e}"))?;
    let mut out = String::new();
    for index in 0..count {
        match state.full_get_segment_text(index) {
            Ok(piece) => out.push_str(&piece),
            Err(_) => continue,
        }
    }
    Ok(tidy(&out))
}

/// Whisper adds its own spacing and sometimes a repeated phrase; keep the text
/// plain so it drops straight into whatever the user is typing in.
fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for word in text.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    // whisper often ends a phrase with a bare space and a line break; nothing to do
    out.trim().to_string()
}
