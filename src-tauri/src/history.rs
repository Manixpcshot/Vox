//! Transcript history: one JSON sidecar per take next to an optional WAV.
//!
//! Files are the source of truth (no database, no index file), so the folder can
//! be browsed, backed up or pruned by hand and the app stays consistent: `list()`
//! reconciles each record with the audio that actually exists on disk.

use std::path::{Path, PathBuf};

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

pub fn clear(dir: &Path) -> Result<usize, String> {
    let entries = list(dir);
    let mut removed = 0;
    for entry in entries {
        if delete(dir, &entry.id).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

/// Keep the newest `keep` records, delete the rest.
pub fn prune(dir: &Path, keep: usize) {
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

pub fn new_id() -> String {
    format!("{:013}", now_millis())
}
