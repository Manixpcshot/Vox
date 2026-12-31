//! Fetching model files from the official TelegramMessenger/TinyASR repository
//! on Hugging Face, and unpacking them into the app's models folder.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::catalog;

const BASE: &str = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/";
pub const VAD_IN: &str = "silero_vad.onnx.gz";
pub const VAD_OUT: &str = "silero_vad.onnx";
pub const PARA_IN: &str = "tinypar.tpar.gz";
pub const PARA_OUT: &str = "tinypar.tpar";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEvent {
    pub id: String,
    pub downloaded: u64,
    pub total: u64,
    pub done: bool,
    pub phase: String,
    pub error: Option<String>,
}

fn emit(app: &AppHandle, id: &str, downloaded: u64, total: u64, done: bool, phase: &str, error: Option<String>) {
    let _ = app.emit(
        "vox://download",
        DownloadEvent { id: id.to_string(), downloaded, total, done, phase: phase.to_string(), error },
    );
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent("Vox/0.1 (+https://github.com/Manixpcshot/Vox)")
        .connect_timeout(Duration::from_secs(25))
        .timeout(Duration::from_secs(60 * 60))
        .build()
        .map_err(|e| format!("err/network: {e}"))
}

/// Download `file` and gunzip it to `target`.
fn fetch_gunzip(app: &AppHandle, id: &str, file: &str, target: &Path) -> Result<(), String> {
    let url = format!("{BASE}{file}");
    let part = target.with_extension("download");
    let result = (|| -> Result<(), String> {
        let client = client()?;
        let mut response = client.get(&url).send().map_err(|e| format!("err/network: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("err/http: {} for {file}", response.status().as_u16()));
        }
        let total = response.content_length().unwrap_or(0);
        emit(app, id, 0, total, false, "download", None);

        let mut out = std::fs::File::create(&part).map_err(|e| format!("err/disk: {e}"))?;
        let mut chunk = vec![0u8; 96 * 1024];
        let mut downloaded = 0u64;
        let mut last = Instant::now();
        loop {
            let read = response.read(&mut chunk).map_err(|e| {
                let _ = std::fs::remove_file(&part);
                format!("err/network: {e}")
            })?;
            if read == 0 {
                break;
            }
            out.write_all(&chunk[..read]).map_err(|e| format!("err/disk: {e}"))?;
            downloaded += read as u64;
            if last.elapsed() > Duration::from_millis(220) {
                emit(app, id, downloaded, total, false, "download", None);
                last = Instant::now();
            }
        }
        out.flush().map_err(|e| format!("err/disk: {e}"))?;
        drop(out);
        emit(app, id, downloaded, total.max(downloaded), false, "extract", None);

        gunzip(&part, target)?;
        let _ = std::fs::remove_file(&part);
        emit(app, id, total.max(downloaded), total.max(downloaded), true, "done", None);
        Ok(())
    })();

    if let Err(e) = &result {
        let _ = std::fs::remove_file(&part);
        emit(app, id, 0, 0, true, "error", Some(e.clone()));
    }
    result
}

fn gunzip(source: &Path, target: &Path) -> Result<(), String> {
    let file = std::fs::File::open(source).map_err(|e| format!("err/disk: {e}"))?;
    let mut decoder = flate2::read::GzDecoder::new(std::io::BufReader::new(file));
    let tmp = target.with_extension("partial");
    let mut out = std::fs::File::create(&tmp).map_err(|e| format!("err/disk: {e}"))?;
    match std::io::copy(&mut decoder, &mut out) {
        Ok(_) => {}
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("err/extract: {e}"));
        }
    }
    out.flush().map_err(|e| format!("err/disk: {e}"))?;
    drop(out);
    std::fs::rename(&tmp, target).map_err(|e| format!("err/disk: {e}"))?;
    Ok(())
}

pub fn install_components(app: &AppHandle, models_dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(models_dir).map_err(|e| format!("err/disk: {e}"))?;
    let vad = models_dir.join(VAD_OUT);
    if !vad.exists() {
        fetch_gunzip(app, "core-vad", VAD_IN, &vad)?;
    }
    let para = models_dir.join(PARA_OUT);
    if !para.exists() {
        // Paragraphing is a nice-to-have: a failure here must not break dictation.
        if let Err(e) = fetch_gunzip(app, "core-para", PARA_IN, &para) {
            eprintln!("[vox] tinypar download failed: {e}");
            emit(app, "core-para", 0, 0, true, "error", Some(e));
        }
    }
    Ok(())
}

/// Where the translation models live, next to the language packs.
pub fn mt_dir(models_dir: &Path) -> PathBuf {
    models_dir.join("translate")
}

pub fn install_mt(app: &AppHandle, models_dir: &Path, id: &str) -> Result<(), String> {
    let def = catalog::mt_find(id).ok_or_else(|| format!("err/unknown_pack: {id}"))?;
    let dir = mt_dir(models_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("err/disk: {e}"))?;
    let target = dir.join(def.file);
    if target.exists() {
        return Ok(());
    }
    let url = format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{}", def.file);
    fetch_flat(app, def.id, &url, &target)?;
    // A connection that dies mid-file leaves a truncated model: reject anything
    // that is obviously short so the UI offers the download again.
    let size = std::fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0);
    if size < def.bytes / 2 {
        let _ = std::fs::remove_file(&target);
        return Err(format!("err/incomplete: {size} of about {} bytes", def.bytes));
    }
    Ok(())
}

/// Download straight into `target` (no unpacking).
fn fetch_flat(app: &AppHandle, id: &str, url: &str, target: &Path) -> Result<(), String> {
    let part = target.with_extension("download");
    let result = (|| -> Result<(), String> {
        let client = client()?;
        let mut response = client.get(url).send().map_err(|e| format!("err/network: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("err/http: {}", response.status().as_u16()));
        }
        let total = response.content_length().unwrap_or(0);
        emit(app, id, 0, total, false, "download", None);

        let mut out = std::fs::File::create(&part).map_err(|e| format!("err/disk: {e}"))?;
        let mut chunk = vec![0u8; 128 * 1024];
        let mut downloaded = 0u64;
        let mut last = Instant::now();
        loop {
            let read = response.read(&mut chunk).map_err(|e| format!("err/network: {e}"))?;
            if read == 0 {
                break;
            }
            out.write_all(&chunk[..read]).map_err(|e| format!("err/disk: {e}"))?;
            downloaded += read as u64;
            if last.elapsed() > Duration::from_millis(220) {
                emit(app, id, downloaded, total, false, "download", None);
                last = Instant::now();
            }
        }
        out.flush().map_err(|e| format!("err/disk: {e}"))?;
        drop(out);
        std::fs::rename(&part, target).map_err(|e| format!("err/disk: {e}"))?;
        emit(app, id, total.max(downloaded), total.max(downloaded), true, "done", None);
        Ok(())
    })();

    if let Err(e) = &result {
        let _ = std::fs::remove_file(&part);
        emit(app, id, 0, 0, true, "error", Some(e.clone()));
    }
    result
}

pub fn install(app: &AppHandle, models_dir: &Path, pack_id: &str) -> Result<(), String> {
    let pack = catalog::find(pack_id).ok_or_else(|| format!("err/unknown_pack: {pack_id}"))?;
    install_components(app, models_dir)?;
    let target: PathBuf = models_dir.join(format!("{}.tzf", pack.id));
    if target.exists() {
        return Ok(());
    }
    fetch_gunzip(app, pack.id, pack.file, &target)
}
