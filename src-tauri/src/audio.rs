//! Microphone capture (WASAPI through cpal), resampling to the 16 kHz mono the
//! recognizer wants, a level-only monitor for the settings page, and the small
//! WAV writer used for saved recordings.
//!
//! The `cpal` stream is not `Send` on every backend, so it lives on its own
//! thread; the rest of the app only ever touches a small handle.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample};

pub const TARGET_RATE: u32 = 16_000;

/// Every input device the host reports, de-duplicated, in enumeration order.
pub fn inputs() -> Vec<String> {
    let host = cpal::default_host();
    let mut names: Vec<String> = Vec::new();
    if let Ok(devices) = host.input_devices() {
        for device in devices {
            if let Ok(name) = device.name() {
                if !names.iter().any(|existing| existing == &name) {
                    names.push(name);
                }
            }
        }
    }
    names
}

pub fn default_input() -> Option<String> {
    cpal::default_host().default_input_device().and_then(|d| d.name().ok())
}

fn resolve(host: &cpal::Host, wanted: Option<&str>) -> Option<cpal::Device> {
    if let Some(name) = wanted.map(str::trim).filter(|name| !name.is_empty()) {
        if let Ok(devices) = host.input_devices() {
            for device in devices {
                if device.name().map(|actual| actual == name).unwrap_or(false) {
                    return Some(device);
                }
            }
        }
    }
    // Missing/stale device name: fall back to the system default instead of failing.
    host.default_input_device()
}

pub struct RecorderHandle {
    stop: Sender<()>,
    done: Receiver<Result<Vec<f32>, String>>,
    peak: Arc<AtomicU32>,
    started: Instant,
    /// Live capture buffer, shared with the audio callback (device rate).
    sink: Arc<Mutex<Vec<f32>>>,
    /// Device sample rate, filled in once the stream is running.
    rate: Arc<AtomicU32>,
}

impl RecorderHandle {
    /// Current input peak, 0.0..=1.0.
    pub fn level(&self) -> f32 {
        f32::from_bits(self.peak.load(Ordering::Relaxed))
    }

    pub fn elapsed(&self) -> f32 {
        self.started.elapsed().as_secs_f32()
    }

    /// Everything captured since the last call, resampled to 16 kHz, while the
    /// stream keeps running. This is what makes live dictation possible: the
    /// recognizer can work on one phrase while the next one is being spoken.
    pub fn drain(&self) -> Vec<f32> {
        let raw = self
            .sink
            .lock()
            .map(|mut buffer| std::mem::take(&mut *buffer))
            .unwrap_or_default();
        resample(&raw, self.rate.load(Ordering::Relaxed))
    }

    /// Stop the capture thread and take the recording, resampled to 16 kHz.
    pub fn finish(self) -> Result<Vec<f32>, String> {
        let _ = self.stop.send(());
        match self.done.recv_timeout(Duration::from_secs(30)) {
            Ok(result) => result,
            Err(_) => Err("err/mic: capture thread did not answer".to_string()),
        }
    }

    /// Stop and throw the audio away.
    pub fn discard(self) {
        let _ = self.stop.send(());
    }
}

pub struct MonitorHandle {
    stop: Sender<()>,
    peak: Arc<AtomicU32>,
}

impl MonitorHandle {
    pub fn level(&self) -> f32 {
        f32::from_bits(self.peak.load(Ordering::Relaxed))
    }

    pub fn stop(self) {
        let _ = self.stop.send(());
    }
}

pub fn start(device: Option<String>, gain: f32) -> Result<RecorderHandle, String> {
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (done_tx, done_rx) = mpsc::channel::<Result<Vec<f32>, String>>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let peak = Arc::new(AtomicU32::new(0.0f32.to_bits()));
    let sink = Arc::new(Mutex::new(Vec::<f32>::new()));
    let rate = Arc::new(AtomicU32::new(TARGET_RATE));

    let thread_sink = Arc::clone(&sink);
    let thread_peak = Arc::clone(&peak);
    let thread_rate = Arc::clone(&rate);
    std::thread::Builder::new()
        .name("vox-capture".to_string())
        .spawn(move || {
            capture(device, gain, Some(thread_sink), thread_peak, thread_rate, ready_tx, stop_rx, Some(done_tx))
        })
        .map_err(|e| format!("err/mic: {e}"))?;

    match ready_rx.recv_timeout(Duration::from_secs(6)) {
        Ok(Ok(())) => Ok(RecorderHandle {
            stop: stop_tx,
            done: done_rx,
            peak,
            started: Instant::now(),
            sink,
            rate,
        }),
        Ok(Err(e)) => Err(e),
        Err(_) => Err("err/mic: device did not start".to_string()),
    }
}

pub fn start_monitor(device: Option<String>, gain: f32) -> Result<MonitorHandle, String> {
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let peak = Arc::new(AtomicU32::new(0.0f32.to_bits()));
    let thread_peak = Arc::clone(&peak);

    std::thread::Builder::new()
        .name("vox-monitor".to_string())
        .spawn(move || {
            capture(
                device,
                gain,
                None,
                thread_peak,
                Arc::new(AtomicU32::new(TARGET_RATE)),
                ready_tx,
                stop_rx,
                None,
            )
        })
        .map_err(|e| format!("err/mic: {e}"))?;

    match ready_rx.recv_timeout(Duration::from_secs(6)) {
        Ok(Ok(())) => Ok(MonitorHandle { stop: stop_tx, peak }),
        Ok(Err(e)) => Err(e),
        Err(_) => Err("err/mic: device did not start".to_string()),
    }
}

fn capture(
    device_name: Option<String>,
    gain: f32,
    sink: Option<Arc<Mutex<Vec<f32>>>>,
    peak: Arc<AtomicU32>,
    rate_cell: Arc<AtomicU32>,
    ready: Sender<Result<(), String>>,
    stop: Receiver<()>,
    done: Option<Sender<Result<Vec<f32>, String>>>,
) {
    let host = cpal::default_host();
    let Some(device) = resolve(&host, device_name.as_deref()) else {
        let _ = ready.send(Err("err/no_device".to_string()));
        return;
    };
    let supported = match device.default_input_config() {
        Ok(config) => config,
        Err(e) => {
            let _ = ready.send(Err(format!("err/mic: {e}")));
            return;
        }
    };

    let rate = supported.sample_rate().0;
    rate_cell.store(rate, Ordering::Relaxed);
    let channels = supported.channels() as usize;
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let gain = gain.clamp(0.25, 4.0);

    macro_rules! make {
        ($t:ty) => {
            build_stream::<$t>(&device, &config, channels, sink.clone(), Arc::clone(&peak), gain)
        };
    }

    let stream = match format {
        SampleFormat::F32 => make!(f32),
        SampleFormat::I16 => make!(i16),
        SampleFormat::U16 => make!(u16),
        SampleFormat::I32 => make!(i32),
        SampleFormat::I8 => make!(i8),
        SampleFormat::U8 => make!(u8),
        SampleFormat::F64 => make!(f64),
        other => Err(format!("err/mic: unsupported sample format {other:?}")),
    };

    let stream = match stream {
        Ok(stream) => stream,
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    if let Err(e) = stream.play() {
        let _ = ready.send(Err(format!("err/mic: {e}")));
        return;
    }
    let _ = ready.send(Ok(()));

    let _ = stop.recv();
    drop(stream);
    peak.store(0.0f32.to_bits(), Ordering::Relaxed);

    if let Some(done) = done {
        let raw = sink
            .and_then(|buffer| buffer.lock().ok().map(|mut samples| std::mem::take(&mut *samples)))
            .unwrap_or_default();
        let _ = done.send(Ok(resample(&raw, rate)));
    }
}

fn build_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    channels: usize,
    sink: Option<Arc<Mutex<Vec<f32>>>>,
    peak: Arc<AtomicU32>,
    gain: f32,
) -> Result<cpal::Stream, String>
where
    T: SizedSample + Send + 'static,
    f32: FromSample<T>,
{
    let channels = channels.max(1);
    let on_error = |e| eprintln!("[vox] audio stream error: {e}");
    device
        .build_input_stream(
            config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                let mut collected = sink.as_ref().and_then(|buffer| buffer.lock().ok());
                let mut loudest = 0.0f32;
                for frame in data.chunks(channels) {
                    let mut mixed = 0.0f32;
                    for &sample in frame {
                        let value: f32 = Sample::from_sample(sample);
                        mixed += value;
                    }
                    let mono = ((mixed / channels as f32) * gain).clamp(-1.0, 1.0);
                    let level = mono.abs();
                    if level > loudest {
                        loudest = level;
                    }
                    if let Some(samples) = collected.as_mut() {
                        samples.push(mono);
                    }
                }
                peak.store(loudest.min(1.0).to_bits(), Ordering::Relaxed);
            },
            on_error,
            None,
        )
        .map_err(|e| format!("err/mic: {e}"))
}

/// Windowed-sinc resampler down to [`TARGET_RATE`] mono.
pub fn resample(input: &[f32], from: u32) -> Vec<f32> {
    if input.is_empty() || from == 0 {
        return Vec::new();
    }
    if from == TARGET_RATE {
        return input.to_vec();
    }
    let ratio = TARGET_RATE as f64 / from as f64;
    let out_len = (input.len() as f64 * ratio).floor() as usize;
    let half = 12i64;
    let cutoff = ratio.min(1.0) * 0.92;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let center = i as f64 / ratio;
        let base = center.floor() as i64;
        let mut sum = 0.0f64;
        let mut weight = 0.0f64;
        for k in (base - half)..=(base + half) {
            if k < 0 || k as usize >= input.len() {
                continue;
            }
            let t = center - k as f64;
            let window = 0.5 + 0.5 * (std::f64::consts::PI * t / half as f64).cos();
            let gain = if t.abs() < 1e-9 {
                1.0
            } else {
                let u = std::f64::consts::PI * cutoff * t;
                u.sin() / u
            };
            let w = cutoff * gain * window;
            sum += input[k as usize] as f64 * w;
            weight += w;
        }
        let value = if weight.abs() > 0.25 { sum / weight } else { sum };
        out.push(value as f32);
    }
    out
}

/// Minimal 16-bit PCM mono WAV writer.
pub fn write_wav(path: &std::path::Path, samples: &[f32], rate: u32) -> std::io::Result<()> {
    use std::io::Write;
    let data_len = (samples.len() * 2) as u32;
    let mut file = std::fs::File::create(path)?;
    file.write_all(b"RIFF")?;
    file.write_all(&(36 + data_len).to_le_bytes())?;
    file.write_all(b"WAVEfmt ")?;
    file.write_all(&16u32.to_le_bytes())?;
    file.write_all(&1u16.to_le_bytes())?;
    file.write_all(&1u16.to_le_bytes())?;
    file.write_all(&rate.to_le_bytes())?;
    file.write_all(&(rate * 2).to_le_bytes())?;
    file.write_all(&2u16.to_le_bytes())?;
    file.write_all(&16u16.to_le_bytes())?;
    file.write_all(b"data")?;
    file.write_all(&data_len.to_le_bytes())?;
    let mut pcm = Vec::with_capacity(samples.len() * 2);
    for &sample in samples {
        let value = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
        pcm.extend_from_slice(&value.to_le_bytes());
    }
    file.write_all(&pcm)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::resample;

    #[test]
    fn downsamples_to_expected_length() {
        let input = vec![0.25f32; 48_000];
        let out = resample(&input, 48_000);
        assert_eq!(out.len(), 16_000);
        assert!(out[8_000] > 0.2 && out[8_000] < 0.3);
    }

    #[test]
    fn keeps_16k_untouched() {
        let input = vec![0.1f32; 1_234];
        assert_eq!(resample(&input, 16_000), input);
    }
}
