//! Thin wrapper around `tinyasr`: load a pack, run the full-context pass over a
//! finished recording, hand out text piece by piece while it decodes.

use std::path::Path;

use crate::audio::TARGET_RATE;

pub struct Engine {
    pub pack: String,
    pub threads: usize,
    models: tinyasr::Models,
}

impl Engine {
    pub fn load(dir: &Path, pack: &str, threads: usize) -> Result<Engine, String> {
        let asr = dir.join(format!("{pack}.tzf"));
        let vad = dir.join("silero_vad.onnx");
        if !asr.exists() {
            return Err("err/model_missing".to_string());
        }
        if !vad.exists() {
            return Err("err/vad_missing".to_string());
        }
        let mut models = tinyasr::Models::load_file(asr.as_path(), vad.as_path())
            .map_err(|e| format!("err/load: {e}"))?;
        let para = dir.join("tinypar.tpar");
        if para.exists() {
            if let Err(e) = models.set_para_file(Some(para.as_path())) {
                eprintln!("[vox] tinypar ignored: {e}");
            }
        }
        models.set_threads(threads.max(1));
        Ok(Engine { pack: pack.to_string(), threads, models })
    }

    pub fn langs(&self) -> Vec<String> {
        self.models.langs().iter().map(|l| (*l).to_string()).collect()
    }

    pub fn transcribe(
        &self,
        pcm: &[f32],
        lang: &str,
        beam: usize,
        on_progress: &mut dyn FnMut(&str),
    ) -> Result<String, String> {
        if pcm.is_empty() {
            return Ok(String::new());
        }
        let mut transcription = tinyasr::Transcription::new(&self.models, lang, beam.max(1))?;
        transcription.push(pcm);
        transcription.finish();

        let mut text = Builder::default();
        for piece in transcription {
            for word in piece {
                text.push(&word);
            }
            on_progress(text.text());
        }
        Ok(text.finish())
    }

    pub fn seconds(pcm_len: usize) -> f32 {
        pcm_len as f32 / TARGET_RATE as f32
    }
}

/// Puts recognized words back together, honouring the "no space before me" flag
/// tinyasr sets for punctuation and for paragraph breaks.
#[derive(Default)]
struct Builder {
    out: String,
    started: bool,
}

impl Builder {
    fn push(&mut self, word: &tinyasr::Word) {
        let raw = word.text.as_str();
        if raw == "\n" || raw == "\n\n" {
            self.out.push_str(raw);
            self.started = true;
            return;
        }
        let piece = raw.trim();
        if piece.is_empty() {
            return;
        }
        if self.started && !word.join {
            self.out.push(' ');
        }
        self.out.push_str(piece);
        self.started = true;
    }

    fn text(&self) -> &str {
        self.out.trim_end()
    }

    fn finish(&self) -> String {
        self.out.trim().to_string()
    }
}
