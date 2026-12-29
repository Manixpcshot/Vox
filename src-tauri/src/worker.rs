//! One long-lived thread that owns the loaded recognizer. Keeping the models on
//! a thread of their own means the webview never waits on a mutex and the
//! (rather large) model buffers are loaded exactly once per configuration.

use std::path::PathBuf;
use std::sync::mpsc::Receiver;

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

use crate::engine::Engine;
use crate::Transcript;

pub struct Job {
    pub app: AppHandle,
    pub pack: String,
    pub lang: String,
    pub beam: usize,
    pub threads: usize,
    pub pcm: Vec<f32>,
    pub reply: oneshot::Sender<Result<Transcript, String>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Partial {
    text: String,
}

pub fn spawn(models_dir: PathBuf, jobs: Receiver<Job>) {
    let worker = std::thread::Builder::new()
        .name("vox-asr".to_string())
        .spawn(move || run(models_dir, jobs));
    if let Err(e) = worker {
        eprintln!("[vox] could not start the recognizer thread: {e}");
    }
}

fn run(models_dir: PathBuf, jobs: Receiver<Job>) {
    let mut engine: Option<Engine> = None;
    while let Ok(job) = jobs.recv() {
        let reload = match engine.as_ref() {
            Some(current) => current.pack != job.pack || current.threads != job.threads,
            None => true,
        };
        if reload {
            engine = None;
            match Engine::load(&models_dir, &job.pack, job.threads) {
                Ok(loaded) => engine = Some(loaded),
                Err(e) => {
                    let _ = job.reply.send(Err(e));
                    continue;
                }
            }
        }

        let duration = Engine::seconds(job.pcm.len());
        let lang = job.lang.clone();
        let started = std::time::Instant::now();
        let app = job.app.clone();
        let mut progress = |text: &str| {
            let _ = app.emit("vox://partial", Partial { text: text.to_string() });
        };

        let result = match engine.as_ref() {
            Some(current) => current.transcribe(&job.pcm, &job.lang, job.beam, &mut progress),
            None => Err("err/model_missing".to_string()),
        };

        let payload = result.map(|text| Transcript {
            text,
            duration,
            lang: lang.clone(),
            ms: started.elapsed().as_millis() as u64,
        });
        let _ = job.reply.send(payload);
    }
    eprintln!("[vox] recognizer thread stopped");
}
