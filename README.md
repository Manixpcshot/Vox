# Vox

**Offline speech to text for Windows** — press the microphone, speak, get clean text with
punctuation. Powered by [TinyASR](https://github.com/dkaraush/tinyasr), the int4 speech model
Telegram open-sourced: ~30 MB per language pack, no GPU, no cloud, no account.

Rust + Tauri 2 + WebView2, React/TypeScript UI in **English** (default) and **فارسی**.

## Download

Grab `Vox_x.y.z_x64-setup.exe` from the [latest release](https://github.com/Manixpcshot/Vox/releases/latest).
Vox updates itself from this repository after that.

## First run

1. Open **Models** and download the recommended **English + Persian** pack (~30 MB, from
   [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR)) plus the core
   components (voice detection + paragraphing).
2. Go to **Dictate**, pick a language, hit the mic, speak, hit stop.
3. Copy the text — or keep it as `.txt` / `.wav` next to the app data.

All 38 TinyASR language packs are listed in **Models**: Arabic, Spanish, French, German, Hindi,
Chinese, Japanese, Turkish, Russian, Dutch, … Download only what you need.

## Build

```bash
npm ci
npm run build
npm run app:build   # Windows installer in src-tauri/target/release/bundle/nsis
```

## Release

Every change ships a release:

```bash
./scripts/release.sh        # bump patch, tag, push, CI builds + publishes
```

See [`agent.md`](agent.md) for the full operating manual (architecture, release skill, updater key,
i18n rules) — it is attached to every release too.

## Licence

GPL-3.0-or-later. TinyASR and its models are GPL-3.0; Silero VAD is MIT.
Not affiliated with Telegram.
