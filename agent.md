# agent.md — Vox operating manual for AI agents

> **Read this first, every session.** Vox is a Windows desktop app that turns speech into text
> offline with [TinyASR](https://github.com/dkaraush/tinyasr) (the speech model Telegram open-sourced).
> This file is also uploaded as an asset on **every GitHub release**, so the rules travel with the build.

---

## 0. The one rule that is never skipped

**Every change ends with a published release.**

A change is not "done" until `gh release list` shows a new tag for it. Not a commit, not a push —
a **release**. Use the skill in §5.1. If a build fails, fix it and release again (bump the patch
version every attempt, tags are immutable).

---

## 1. What Vox is

| | |
|---|---|
| Stack | Rust + WebView. **Tauri 2** (Rust backend, WebView2 frontend), React 18 + TypeScript + Vite |
| Target | **Windows 10/11 x64 only** for now (NSIS installer, `currentUser` install mode) |
| ASR | `tinyasr` (Rust crate, pinned git revision) — int4 Zipformer2 transducer, 16 kHz mono f32 in |
| Models | Language packs downloaded at runtime from `TelegramMessenger/TinyASR` on Hugging Face |
| Updates | `tauri-plugin-updater` → `https://github.com/Manixpcshot/Vox/releases/latest/download/latest.json` |
| Microphone | `cpal` (WASAPI) capture thread; device chosen by name, input gain 0.25–4× applied at capture |
| Startup | `tauri-plugin-autostart` (registry `Run` key via plugin) with the `--minimized` argument |
| Quick dictation | `tauri-plugin-global-shortcut` (`Ctrl+Alt+Space`, user-editable) → record → same worker thread → clipboard + `Ctrl+V` into the window that had focus |
| UI languages | **English (default)**, **Persian/فارسی (second, RTL)** |
| Licence | GPL-3.0-or-later (required: tinyasr and its models are GPL-3.0) |

Repository: <https://github.com/Manixpcshot/Vox>

### Data layout (per user, at runtime)

```
%APPDATA%\io.github.manixpcshot.vox\
  settings.json            uiLang, theme, pack, lang, beam, threads, micDevice, micGain,
                           keepAudio, autoUpdate
  models\<pack>.tzf        uncompressed recognizer, e.g. en-fa.tzf
  models\silero_vad.onnx   required VAD
  models\tinypar.tpar      optional paragraphing
  recordings\vox-<ts>.wav  saved takes (when keepAudio is on)
  exports\vox-<ts>.txt     "Save as .txt" output
```

---

## 2. Code map

```
src/                      frontend (React + TS)
  App.tsx                 shell: glass header, tabs, settings, update banner, toasts
  components/Dictate.tsx  voice orb, level-reactive rings + waveform, transcript
  components/Models.tsx   pack catalogue, downloads with progress, core components
  components/SettingsView.tsx  language, theme picker, tuning, about
  components/Icons.tsx    the whole inline SVG icon set (no icon fonts, no network)
  components/Background.tsx    drifting aurora blobs + grain layer
  main.tsx                mounts React and the three bundled variable fonts
  theme.ts                the 6 themes + which ornament each one wears
  components/Motif.tsx    one SVG pattern per theme, drawn behind the glass
  overlay.tsx + overlay.html   the floating dictation pill (second Vite entry): state orb, 30-bar
                               mirrored wave driven by the real peak, timer, hint line, result preview
  updater.ts              update state machine (check → available → download → install)
  components/ReleaseNotes.tsx   release body → small article with NEW/FIX/FAST badges
  time.ts                 relative timestamps + byte formatting for the settings page
  bridge.ts               typed wrappers over every Tauri command
  i18n.ts                 en + fa dictionaries, pack labels, language names
  styles.css              design system: theme variables, glass, motion keyframes
src-tauri/
  src/lib.rs              state, every #[tauri::command], app setup
  src/audio.rs            cpal capture + level-only monitor threads, device pick, input gain,
                          sinc resampler to 16 kHz, WAV writer
  src/engine.rs           tinyasr wrapper (load pack, full-context pass, word joining)
  src/worker.rs           dedicated recognizer thread (owns the models, runs jobs)
  src/download.rs         Hugging Face fetch + gunzip + progress events
  src/catalog.rs          the 38 TinyASR language packs (id, file, langs, size)
  src/settings.rs         persisted settings
  tauri.conf.json         window, bundle, updater endpoints + public key
  capabilities/default.json
.github/workflows/ci.yml       typecheck + `cargo check` on Windows (every push)
.github/workflows/release.yml  build, sign, publish, attach agent.md (on `v*` tag)
.github/updater/vox.key        updater signing key (see §6)
scripts/release.sh             the release skill in executable form
scripts/bump-version.mjs       syncs version across package.json / tauri.conf.json / Cargo.toml
```

Window & first run:

- The main window is **frameless** (`decorations: false`). `components/WindowControls.tsx` draws
  minimize / maximize / close inside our own header, which carries `data-tauri-drag-region`
  (permissions in `capabilities/default.json`). Rounded corners are asked from DWM
  (`shell::round_corners`, attribute 33) because undecorated windows lose them.
- Closing hides the window (tray keeps the app alive). Autostart launches with `--minimized`, which
  is handled in `setup()` by hiding the main window.
- `settings.onboarded` gates the first-run flow (`components/Onboarding.tsx`): language → microphone
  → model → shortcut/startup → ready. `settings::load` marks an existing `settings.json` **without**
  the field as onboarded, so upgrades never see it again.

History invariants:

- `<data dir>/history/<id>.json` (metadata + text) next to `<id>.wav` (when `keepAudio`). **No index
  file** — the folder is the database, so it can be browsed, copied or pruned by hand; `list()`
  reconciles `hasAudio`/`size` with what is really on disk.
- Both paths write here: `stop_recording` (source `app`) and `quick::finish_inner` (source `hotkey`).
  `prune()` keeps `history_max` (20–5000) newest entries and deletes the rest.
- Ids are epoch milliseconds, and `delete()` only accepts `[0-9-_]`, so a request can never escape
  the folder. Audio playback in the UI uses the asset protocol (`$APPDATA/**` scope), not byte
  transfer over IPC.

Live mode invariants (Settings → Live, first section):

- One press opens a session, one press closes it. `dictation == "hold"` is bypassed while `live` is
  on (`on_hotkey` treats the release as meaningless); picking "hold" in Settings switches live off and
  turning live on sets the mode back to "toggle".
- The recorder is never stopped between phrases: `RecorderHandle::drain()` hands out 16 kHz audio
  since the last call, so a phrase can be recognised while the next one is spoken. Never reintroduce
  a stop/start per phrase — it drops the first syllable of every phrase.
- A phrase closes on `live_pause` of silence (default 650 ms) or at `MAX_PHRASE` (9 s) and is pasted
  into the focused window, so text appears as the user keeps talking. Silence is trimmed before
  recognition; phrases under 0.5 s or that come back empty are dropped.
- `finish()` must **not** transcribe a live session: it only clears `ACTIVE`, and the live loop
  flushes the last phrase, takes the recorder, writes one history entry (`source: "live"`, whole
  session as its clip) and re-arms `BUSY` while it does.
- A session ends by itself after `live_idle` seconds of silence (default 25 s) and never runs past
  `MAX_LIVE_SECONDS` (10 min) — that cap is what keeps the whole-session audio buffer bounded.

Translation invariants (Settings → Live → Translate to English):

- TinyASR cannot translate, so translation **replaces** the engine for a phrase: whisper.cpp runs with
  the `translate` task, listens in `settings.lang` and writes English. Only the translation is pasted
  (the user's choice); the original text is not written anywhere.
- `whisper-rs` builds the vendored whisper.cpp with cmake and binds it with bindgen, so **both** CI and
  the release job need `LIBCLANG_PATH` (step: “libclang (whisper.cpp bindings)”). Dropping that step
  breaks every Windows build.
- Models are `ggml-*q5_1.bin` files from `ggerganov/whisper.cpp`, downloaded into `<data>/models/translate`.
  `mt::load` caches exactly one context and drops it when the model changes — never hold two whisper
  models at once, they are hundred-megabyte weight blocks.
- A missing model must degrade, never fail: `mt::ready` gates the switch, and a translate error falls
  back to normal TinyASR recognition so the take still produces text.
- `set_no_context(true)` per phrase: whisper must not carry hypotheses from the previous phrase into the
  next one, or live translation starts inventing sentences.

Dictation undo / history replay / mic check invariants:

- `LAST_TYPED` (quick.rs) records **window handle + character count** of what we typed, merged across
  the phrases of one session. `undo_typed` only fires when the foreground window is still that handle —
  never delete text we do not own — and only within `UNDO_WINDOW` (120 s).
- Backspaces go out as one `SendInput` batch (`paste::backspace`); per-key sleeps would take seconds on
  a long sentence.
- Two shortcuts are registered together by `quick::apply_shortcuts`: dictation first (a failure is a
  real error and restores the previous pair), undo second (a failure is logged, never blocks a save).
  `is_undo_shortcut` compares mods+key, not the shortcut id.
- `history_replay` runs the stored WAV through the current pack and rewrites only that record
  (`history::update_text`); `history::read_wav` accepts 16-bit mono/stereo PCM, which is what
  `audio::write_wav` produces.
- `calibrate_mic` refuses while a take or live session owns the microphone, samples ~3.5 s, reports the
  quiet-fifth frame RMS as noise and the absolute peak as headroom, and only *suggests* a gain.

Audit invariants (found by the v0.13.1 line-by-line pass, do not undo):

- `settings::sanitize()` runs on **load and on every save**. It clamps every range, forces `pack`/`lang`
  to a real catalogue pair and `translate_model` to a catalogue id. Never write settings without it:
  the recognizer throws on an unknown language and nothing in the UI can recover from it.
- `LIVE_SESSION` records how the running session *started*. `finish()` and `on_hotkey()` must read that,
  not `settings.live` — using the live setting made "turn live off mid-session" transcribe and paste the
  whole session twice.
- A live session drains one last chunk **after** `ACTIVE=false` and **before** releasing the recorder,
  otherwise the last word before the stop key is always cut. Release the device before transcribing.
- The translation context mmaps the model file on Windows: `mt::forget()` must run **before**
  `remove_file`, or the delete fails with a sharing violation.
- History ids are strictly increasing and `clear()` removes strays (unparsable JSON, orphan WAVs);
  `prune()` sweeps WAVs without a record.
- Frontend `save()` applies instantly and persists after 220 ms, ignoring stale responses. Sliders used
  to fire a disk write per pixel and could roll the UI back when answers arrived out of order.
- Onboarding picks the pack language from the interface language (`pickLang`), not from the pack id
  prefix — `en-fa` used to leave Persian speakers dictating English.

Dictation invariants:

- **Windows repeats `WM_HOTKEY` while the key is held.** `HELD` (an `AtomicBool` latch set on the
  press and cleared on the release) makes only the first edge of a physical press count; without it a
  normal press toggles the take off a few hundred ms later, which reads as "it cuts me off as soon as
  I speak". `toggle()` additionally ignores a second toggle within 250 ms, and `finish()` clears the
  latch in case a release event is ever lost.
- Two shortcut behaviours share one state machine: `toggle` (press/press) and `hold`
  (press = start, release = finish). `on_hotkey(pressed)` reads the mode from settings on every edge,
  so switching modes needs no re-registration.
- `watch()` polls the live peak level every 90 ms. Above `VOICE_FLOOR` (1.2 %) counts as speech; once
  the speaker has been quiet for `silence_ms` (300–4000 ms) the take ends by itself, and 90 s is the
  hard cap either way. If the floor is never crossed the take simply keeps going — auto-stop must
  never eat a quiet microphone.
- **Every transcript** — in-app and hotkey — goes through `text::apply()`: spoken punctuation
  (`comma`/`period`/`new line`, `ویرگول`/`نقطه`/`خط جدید`), then the personal dictionary, then
  whitespace tidying. Never format text in the frontend, or the two paths drift apart.
- Ambiguous words only fire at the end of a take (`نقطه` is also "point"); the whole feature has a
  switch, and the dictionary is capped at 200 rules of 64 chars.

Quick dictation invariants:

- The whole cycle lives in Rust (`quick.rs`), so it keeps working with the window minimised or
  hidden in the tray. The overlay window only *mirrors* state through `quick_state`.
- `ACTIVE` = recording, `BUSY` = transcribing/pasting. Never start a cycle while `BUSY`, never
  take the recorder handle when the main window owns it.
- The overlay is created hidden at startup and is given `WS_EX_NOACTIVATE`, so showing it never
  steals focus from the app the user is typing in. Paste restores the previous clipboard text.
- `set_hotkey` re-registers and, if Windows rejects the combination, puts the old one back and
  returns an error — the settings page then rolls back and shows why.
- Closing the main window hides it instead of exiting (tray has Quit). Watchdog stops a forgotten
  recording after ~90 s.

Release notes:

- `release.yml` composes the release body **before** the build (`fetched-depth: 0`, `git log
  prev..HEAD`), hands it to tauri-action, which writes it into `latest.json` as `notes`. Never put the
  changelog in a static template again — it is generated per tag.
- The app renders that body with `components/ReleaseNotes.tsx` (markdown-lite: sections, bullets,
  `code`, bold) and maps commit prefixes to badges: `feat:` → NEW, `fix:` → FIX, `perf:` → FAST.
  Long notes clamp with a fade + "Show all". The header update tag and the banner's "What's new"
  button both deep-link to Settings → Updates (`initialSection`).

Themes:

- Palette rule: one paper, one ink, one accent, one hairline, low saturation. Personality comes
  from `components/Motif.tsx` (stars, rays, contours, mesh, snow, paper) at 7–13 % opacity, never
  from more colour. `Noel` is the seasonal one: pine paper, muted berry accent, snowflakes.

Mic + updater invariants:

- **Microphone**: `settings.micDevice` ("" = system default) is resolved in `audio::resolve` and
  silently falls back to the default device when a saved name no longer exists — never fail a
  recording because a USB mic was unplugged. Gain is applied **before** clamping in the capture
  callback, so the level meter shows exactly what the recognizer hears. The settings page's
  "Test microphone" uses a *separate*, level-only monitor thread (`start_monitor` /
  `monitor_level` / `stop_monitor`) that never touches the recording path, and it is stopped on
  unmount.
- **Updater**: all state lives in `src/updater.ts` (`idle | checking | latest | available |
  downloading | installing | error`); the banner and the settings card read the same object. Checks
  run once after startup and then every 6 h while `autoUpdate` is on. Never call `check()` while a
  download is in flight (`busy` ref guards it), and always surface `error` in the UI instead of a
  bare throw.

Invariants worth keeping:

- The **recognizer lives on its own thread** (`worker.rs`). Never put `tinyasr::Models` in shared
  state or run it on the webview thread; a job goes in through `std::sync::mpsc`, the answer comes
  back through a `tokio::sync::oneshot`.
- **Downloads** run inside `spawn_blocking`, emit `vox://download` every ~220 ms, and gunzip to a
  `.partial` file before renaming — never leave half-written `.tzf` files behind.
- **Errors cross the IPC boundary as codes**, not prose: `err/model_missing`, `err/vad_missing`,
  `err/no_device`, `err/mic: …`. `src/errors.ts` maps them to localized text. Keep that contract.
- Frontend types are camelCase (`#[serde(rename_all = "camelCase")]` on every crossing struct).

---

## 3. Build & run (Windows, or CI)

```bash
npm ci
npm run build          # tsc --noEmit && vite build   (must pass before any release)
npm run app:dev        # tauri dev — needs a mic, so it is a Windows-only flow
npm run app:build      # produces src-tauri/target/release/bundle/nsis/*.exe + *.sig
```

Prerequisites: Node 20+, Rust stable 1.85+ (edition 2024 dependency), WebView2 runtime,
MSVC build tools. CI uses `windows-latest` and does all of this for you — prefer CI over a local
Windows box when you cannot run one.

Cheap verification that works anywhere:

```bash
npm run build                              # frontend typecheck + bundle
cd src-tauri && cargo check --all-targets  # backend, needs a Windows runner to be meaningful
```

---

## 4. i18n rules

- English is the **primary** language: all new strings land in `en` first.
- Persian is the **second** language: mirror every key into `fa` in `src/i18n.ts`, RTL is handled by
  `document.documentElement.dir`, layout uses logical CSS properties (`inset-inline`, `margin-inline`).
- Transcription languages are **not** UI languages: they come from the installed pack's `langs`
  (`en-fa` → `en`, `fa`). A pack must be installed before its languages are offered.
- Never add Arabic/Spanish/… *interface* translations without being asked; packs for those
  *recognition* languages are already in the Models catalogue.

---

## 5. Skills

### 5.1 `release` — required after every change

```bash
./scripts/release.sh           # patch bump (default)
./scripts/release.sh minor     # or: major / explicit 1.4.2
```

What it does, and what to do by hand if the script is unavailable:

1. `npm run build` — refuse to ship a broken frontend.
2. Bump the version in **three** places (`package.json`, `src-tauri/tauri.conf.json`,
   `src-tauri/Cargo.toml`): `node scripts/bump-version.mjs patch`.
3. `git add -A && git commit -m "release: vX.Y.Z"`.
4. `git tag -a vX.Y.Z -m "Vox vX.Y.Z"` — tags are the release trigger.
5. `git push origin <current branch> && git push origin vX.Y.Z`.
6. `.github/workflows/release.yml` builds on `windows-latest`, signs the updater artifacts, creates
   the GitHub release (`latest.json` included for auto-update) and attaches `agent.md`.
7. Verify: `gh release view vX.Y.Z` and `gh run watch`.

Hard requirements the workflow depends on:

- The tag **must** match `version` in `tauri.conf.json` (`tauri-action` uses `v__VERSION__`).
- `bundle.createUpdaterArtifacts: true` must stay set, otherwise no `.sig`/`latest.json` is produced
  and installed apps stop seeing updates.
- `agent.md` must exist at the repo root — the workflow uploads it to the release.

### 5.2 `verify` — before tagging

```bash
npm run build                     # zero TypeScript errors
git diff --stat                   # know what you are shipping
gh run list --limit 3             # CI status of the last pushes
```

### 5.3 `add-language-pack`

1. Get the file name from <https://huggingface.co/TelegramMessenger/TinyASR/tree/main/models>.
2. Add a `PackDef` in `src-tauri/src/catalog.rs` (id = file name without `.tzf.gz`, langs, exact
   byte size) and a label + native name in `PACK_LABELS` in `src/i18n.ts` (plus `LANG_NAMES`).
3. No other change is needed: downloads, progress, install/delete and the language chips all read
   from the catalogue.
4. Release (§5.1).

### 5.4 `debug-update`

Symptom → cause:

| Symptom | Cause |
|---|---|
| No update banner ever | `latest.json` missing from the latest release, or tag ≠ version in `tauri.conf.json` |
| `signature verification failed` | App was built with a different `bundle.pubkey` than the key that signed the release. Regenerate the pair, update `tauri.conf.json`, re-release, and reinstall (an install signed with the old key cannot update itself) |
| Update downloads, nothing happens | NSIS `passive` install mode needs the app to exit; `process:default` permission and `relaunch()` must stay wired in `App.tsx` |
| Release job fails at signing | `TAURI_SIGNING_PRIVATE_KEY` secret missing **and** `.github/updater/vox.key` unreadable |

### 5.5 `debug-microphone`

- `err/no_device` → `device.default_input_device()` returned `None`: no mic, or Windows privacy
  settings block it (Settings → Privacy → Microphone → allow desktop apps).
- `err/mic: …` with a WASAPI message → exclusive-mode app holds the device; retry after closing it.
- Transcribe but empty text → VAD found no speech; check the WAV in `recordings\` is not silent, and
  that the language matches the pack's code (`fa` audio with `lang = "en"` gives garbage).

---

## 6. Updater signing key (know the trade-off)

`tauri.conf.json` → `plugins.updater.pubkey` is the mini-sign public key. Its private counterpart
lives in **two** places:

- `.github/updater/vox.key` (committed, used by CI when no secret is configured), and
- the `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` repo secrets, which take
  priority when the sandbox cannot set secrets.

This is intentional: the release channel and the signing key live in the same repository, so whoever
can publish a release can already sign one. **If the repository ever changes hands, gains untrusted
collaborators, or is made private for a closed-source build, rotate the key:**

```bash
npx tauri signer generate -w updater.key --password "<pw>"
# put the base64 blob in tauri.conf.json -> plugins.updater.pubkey
# put the base64 private key in .github/updater/vox.key (or the repo secrets)
```

Old installs keep verifying with the old public key — a key rotation requires one manual reinstall
for users, so do it deliberately.

---

## 7. Licensing facts that shape the project

- `tinyasr` library **and** the language packs are **GPL-3.0-or-later**. Shipping Vox binary-only
  is not allowed: the source of the app must stay public under a compatible licence. Keep `LICENSE`
  (GPL-3.0) and keep this repository public.
- Silero VAD (the `.onnx` voice detector) is MIT.
- Models are hosted by Telegram (`TelegramMessenger/TinyASR`); Vox does not bundle them, it fetches
  the exact official files and unzips them. Do not mirror them into this repository.

---

## 8. Style rules

- Rust: `cargo fmt`-clean, no `unwrap()` on anything that can fail at runtime (log and return an
  `err/…` code instead), keep every command small and typed.
- TypeScript: `strict`, no `any`, all IPC types in `src/bridge.ts`.
- UI: glassmorphism over an animated aurora background — `backdrop-filter` panels, 1px hairline
  highlights, gradient accents, one primary action per card. Everything animated uses the shared
  `--ease` curve, and `prefers-reduced-motion` disables it. Logical CSS properties only
  (`inset-inline`, `margin-inline`), so Persian RTL needs no duplicated rules.
- **Themes are variable swaps, not separate stylesheets**: add or change a palette in `theme.ts`
  (id + swatch) and a `[data-theme="<id>"]` block in `styles.css`; the Rust side only stores the id
  (`settings.rs` validates it and falls back to `aurora`). Never hardcode a colour in a component —
  use `var(--accent)`, `var(--glass)`, `var(--line)`, `var(--text)`, `var(--on-accent)`.
- Icons come from `components/Icons.tsx` (`<Icon name="…" />`); do not add icon fonts or emoji.
  The app mark is `name="vox"` — five bars whose ends trace a V, the same shape as the app icon.
- **Typography** is bundled, not assumed: Inter Variable (UI), Manrope Variable (display: titles,
  brand, timer), Vazirmatn Variable (Persian, swapped in by `html[lang="fa"]`), all imported from
  `@fontsource-variable/*` in `main.tsx`. Use `var(--font-ui)` / `var(--font-display)`; never a bare
  `font-family`. Numbers that can change (timer, sizes, word counts) get `font-variant-numeric: tabular-nums`.
- **App icon pipeline**: `src-tauri/icons/source.png` must be a 1024² RGBA image whose corners are
  fully transparent (no white plate behind a rounded tile — that white ring shows up in the taskbar).
  After changing it run `npx tauri icon src-tauri/icons/source.png`, delete the generated
  `icons/android` + `icons/ios` folders (Windows-only project), then release.
- **Windows caches shortcut icons.** A new `icon.ico` is not enough: desktop/taskbar tiles keep the
  old bitmap until the shell cache is dropped. `src-tauri/src/shell.rs` calls
  `SHChangeNotify(SHCNE_ASSOCCHANGED)` + `SHCNE_UPDATEITEM` on the exe, automatically on the first
  launch of every new version (marker: `<data dir>\icon-cache-version`), after every updater
  install, and from the manual "Refresh icon" button in Settings → About. Keep all three paths —
  they cover update-in-place, manual reinstall and pinned shortcuts.
- Comments explain *why*, not *what*. The tinyasr quirks (16 kHz mono, one language per
  transcription, `.tzf` must be gunzipped first) are the ones worth documenting.
