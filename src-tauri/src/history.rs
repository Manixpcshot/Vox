//! Transcript history: one JSON sidecar per take next to an optional WAV.
//!
//! Files are the source of truth (no database, no index file), so the folder can
//! be browsed, backed up or pruned by hand and the app stays consistent: `list()`
//! reconciles each record with the audio that actually exists on disk.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};

use crate::audio;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    /// Unix epoch milliseconds.
    pub created_at: u64,
    pub text: String,
    pub lang: String,
    pub pack: String,
    /// Length of the clip in seconds.
    pub duration: f32,
    /// Time the recognizer needed, in milliseconds.
    pub ms: u64,
    /// "app" for the recorder, "hotkey" for quick dictation.
    pub source: String,
    pub has_audio: bool,
    /// Size of the WAV on disk, in bytes.
    pub size: u64,
    /// Absolute path of the WAV, filled in by `list()`/`save()` for the UI.
    #[serde(default)]
    pub audio_path: Option<String>,
}

pub fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join("history")
}

fn safe_id(id: &str) -> Result<&str, String> {
    if id.is_empty()
        || id.len() > 40
        || !id.chars().all(|c| c.is_ascii_digit() || c == '-' || c == '_')
    {
        return Err(format!("err/bad_id: {id}"));
    }
    Ok(id)
}

/// Write the record (and its audio, when given). Returns what the UI will show.
pub fn save(dir: &Path, mut entry: Entry, pcm: Option<&[f32]>) -> Result<Entry, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("err/disk: {e}"))?;
    if let Some(pcm) = pcm {
        if !pcm.is_empty() {
            let wav = dir.join(format!("{}.wav", entry.id));
            match audio::write_wav(&wav, pcm, audio::TARGET_RATE) {
                Ok(()) => {
                    entry.has_audio = true;
                    entry.size = std::fs::metadata(&wav).map(|meta| meta.len()).unwrap_or(0);
                    entry.audio_path = Some(wav.display().to_string());
                }
                Err(e) => eprintln!("[vox] history audio: {e}"),
            }
        }
    }
    let json = serde_json::to_string_pretty(&entry).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(format!("{}.json", entry.id)), json)
        .map_err(|e| format!("err/disk: {e}"))?;
    Ok(entry)
}

/// Newest first, with `has_audio`/`size` reconciled against the folder.
pub fn list(dir: &Path) -> Vec<Entry> {
    let mut out: Vec<Entry> = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(mut parsed) = serde_json::from_str::<Entry>(&raw) else {
            continue;
        };
        let wav = dir.join(format!("{}.wav", parsed.id));
        parsed.has_audio = wav.exists();
        parsed.size = if parsed.has_audio {
            std::fs::metadata(&wav).map(|meta| meta.len()).unwrap_or(0)
        } else {
            std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0)
        };
        parsed.audio_path = if parsed.has_audio {
            Some(wav.display().to_string())
        } else {
            None
        };
        out.push(parsed);
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    out
}

pub fn delete(dir: &Path, id: &str) -> Result<(), String> {
    let id = safe_id(id)?;
    for ext in ["json", "wav"] {
        let path = dir.join(format!("{id}.{ext}"));
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| format!("err/disk: {e}"))?;
        }
    }
    Ok(())
}

/// Read one of our own WAV files back: 16-bit mono PCM, as `audio::write_wav` writes it.
pub fn read_wav(path: &Path) -> Result<Vec<f32>, String> {
    let raw = std::fs::read(path).map_err(|e| format!("err/disk: {e}"))?;
    if raw.len() < 44 || &raw[0..4] != b"RIFF" || &raw[8..12] != b"WAVE" {
        return Err("err/wav".to_string());
    }
    // Walk the chunks: fmt (format + channels) then data.
    let mut offset = 12usize;
    let mut channels = 1u16;
    let mut bits = 16u16;
    while offset + 8 <= raw.len() {
        let id = &raw[offset..offset + 4];
        let size = u32::from_le_bytes([
            raw[offset + 4],
            raw[offset + 5],
            raw[offset + 6],
            raw[offset + 7],
        ]) as usize;
        let body = offset + 8;
        if id == b"fmt " && body + 16 <= raw.len() {
            channels = u16::from_le_bytes([raw[body + 2], raw[body + 3]]).max(1);
            bits = u16::from_le_bytes([raw[body + 14], raw[body + 15]]);
        } else if id == b"data" {
            let end = (body + size).min(raw.len());
            let data = &raw[body..end];
            if bits != 16 {
                return Err("err/wav".to_string());
            }
            let channels = channels as usize;
            let mut out = Vec::with_capacity(data.len() / 2 / channels);
            for frame in data.chunks_exact(2 * channels) {
                let mut mixed = 0.0f32;
                for channel in 0..channels {
                    let at = channel * 2;
                    let sample = i16::from_le_bytes([frame[at], frame[at + 1]]);
                    mixed += sample as f32 / 32_768.0;
                }
                out.push(mixed / channels as f32);
            }
            return Ok(out);
        }
        offset = body + size + (size % 2);
    }
    Err("err/wav".to_string())
}

/// Replace the text of an existing record (used after re-recognising its clip).
pub fn update_text(
    dir: &Path,
    id: &str,
    text: &str,
    lang: &str,
    pack: &str,
) -> Result<Entry, String> {
    let id = safe_id(id)?;
    let file = dir.join(format!("{id}.json"));
    let raw = std::fs::read_to_string(&file).map_err(|e| format!("err/disk: {e}"))?;
    let mut entry: Entry = serde_json::from_str(&raw).map_err(|e| format!("err/record: {e}"))?;
    entry.text = text.to_string();
    entry.lang = lang.to_string();
    entry.pack = pack.to_string();
    entry.created_at = entry.created_at.max(1);
    let json = serde_json::to_string_pretty(&entry).map_err(|e| e.to_string())?;
    std::fs::write(&file, json).map_err(|e| format!("err/disk: {e}"))?;
    let wav = dir.join(format!("{id}.wav"));
    entry.has_audio = wav.exists();
    entry.size = if entry.has_audio {
        std::fs::metadata(&wav).map(|meta| meta.len()).unwrap_or(0)
    } else {
        std::fs::metadata(&file).map(|meta| meta.len()).unwrap_or(0)
    };
    entry.audio_path = if entry.has_audio { Some(wav.display().to_string()) } else { None };
    Ok(entry)
}

/// `YYYY-MM-DD-HHMM`, for export file names.
pub fn stamp() -> String {
    date_of(now_millis()).replace(' ', "-").replace(':', "")
}

/// `YYYY-MM-DD HH:MM` in UTC, so an export reads like a date without pulling in
/// a datetime crate for six lines of civil-calendar arithmetic.
fn date_of(millis: u64) -> String {
    let seconds = millis / 1000;
    let days = (seconds / 86_400) as i64;
    let rest = seconds % 86_400;
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!(
        "{year:04}-{m:02}-{d:02} {:02}:{:02}",
        rest / 3600,
        (rest % 3600) / 60
    )
}

/// Write every record to a Markdown file in `exports/`, newest first.
pub fn export(dir: &Path, stamp: &str) -> Result<PathBuf, String> {
    let entries = list(dir);
    if entries.is_empty() {
        return Err("err/history_empty".to_string());
    }
    let out_dir = dir.join("exports");
    std::fs::create_dir_all(&out_dir).map_err(|e| format!("err/disk: {e}"))?;
    let mut body = String::from("# Vox transcripts\n\n");
    for entry in entries {
        body.push_str(&format!(
            "## {} · {} · {}s\n\n{}\n\n",
            date_of(entry.created_at),
            entry.lang.to_uppercase(),
            (entry.duration * 10.0).round() / 10.0,
            entry.text
        ));
    }
    let path = out_dir.join(format!("vox-{stamp}.md"));
    std::fs::write(&path, body).map_err(|e| format!("err/disk: {e}"))?;
    Ok(path)
}

pub fn clear(dir: &Path) -> Result<usize, String> {
    let entries = list(dir);
    let removed = entries.len();
    for entry in &entries {
        let _ = delete(dir, &entry.id);
    }
    // Records whose JSON could not be parsed are invisible to `list`, and a WAV
    // whose JSON write failed is an orphan: "clear" has to mean an empty folder.
    if let Ok(read) = std::fs::read_dir(dir) {
        for file in read.flatten() {
            let path = file.path();
            let ext = path.extension().and_then(|ext| ext.to_str()).unwrap_or("");
            if matches!(ext, "json" | "wav" | "partial" | "download") {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    Ok(removed)
}

/// Remove audio files no record points at (e.g. a crash between the two writes).
fn sweep(dir: &Path) {
    let Ok(read) = std::fs::read_dir(dir) else {
        return;
    };
    for file in read.flatten() {
        let path = file.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("wav") {
            continue;
        }
        if let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) {
            if !dir.join(format!("{stem}.json")).exists() {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

/// Keep the newest `keep` records, delete the rest.
pub fn prune(dir: &Path, keep: usize) {
    sweep(dir);
    let mut entries = list(dir);
    if entries.len() <= keep {
        return;
    }
    for entry in entries.split_off(keep) {
        let _ = delete(dir, &entry.id);
    }
}

pub fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Strictly increasing, so two takes finishing in the same millisecond can never
/// overwrite each other's record.
pub fn new_id() -> String {
    static LAST: AtomicU64 = AtomicU64::new(0);
    loop {
        let now = now_millis();
        let previous = LAST.load(Ordering::SeqCst);
        let next = if now > previous { now } else { previous + 1 };
        if LAST
            .compare_exchange(previous, next, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            return format!("{next:013}");
        }
    }
}
