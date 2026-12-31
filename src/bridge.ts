import { invoke } from "@tauri-apps/api/core";

export type ReplaceRule = { from: string; to: string };

export type Settings = {
  uiLang: string;
  theme: string;
  pack: string;
  lang: string;
  beam: number;
  threads: number;
  micDevice: string;
  micGain: number;
  keepAudio: boolean;
  autoUpdate: boolean;
  hotkey: string;
  undoHotkey: string;
  autoPaste: boolean;
  onboarded: boolean;
  dictation: string;
  autoStop: boolean;
  silenceMs: number;
  voicePunct: boolean;
  cues: boolean;
  dictionary: ReplaceRule[];
  history: boolean;
  historyMax: number;
  live: boolean;
  livePause: number;
  liveIdle: number;
  liveType: boolean;
  translate: boolean;
  translateModel: string;
};

export type MicReport = {
  noise: number;
  peak: number;
  gain: number;
  clipping: boolean;
  seconds: number;
};

export type MtModel = { id: string; installed: boolean; bytes: number };
export type TranslateReport = { model: string; models: MtModel[] };

export type Pack = {
  id: string;
  file: string;
  langs: string[];
  bytes: number;
  installed: boolean;
  recommended: boolean;
};

export type Components = { vad: boolean; para: boolean };

export type Catalog = {
  packs: Pack[];
  components: Components;
  modelsDir: string;
};

export type Transcript = {
  text: string;
  duration: number;
  lang: string;
  ms: number;
};

export type AppInfo = {
  version: string;
  modelsDir: string;
  recordingsDir: string;
  historyDir: string;
};

export type HistoryEntry = {
  id: string;
  createdAt: number;
  text: string;
  lang: string;
  pack: string;
  duration: number;
  ms: number;
  source: string;
  hasAudio: boolean;
  size: number;
  audioPath?: string | null;
};

export type DownloadEvent = {
  id: string;
  downloaded: number;
  total: number;
  done: boolean;
  phase: string;
  error?: string | null;
};

export type PartialEvent = { text: string };

export type Inputs = { devices: string[]; default: string | null };

export type QuickState = {
  state: string;
  text: string;
  error: string | null;
  level: number;
  elapsed: number;
};

export const api = {
  appInfo: () => invoke<AppInfo>("app_info"),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  catalog: () => invoke<Catalog>("catalog"),
  downloadPack: (packId: string) => invoke<void>("download_pack", { packId }),
  translateState: () => invoke<TranslateReport>("translate_state"),
  downloadTranslate: (id: string) => invoke<void>("download_translate", { id }),
  deleteTranslate: (id: string) => invoke<void>("delete_translate", { id }),
  downloadComponents: () => invoke<void>("download_components"),
  deletePack: (packId: string) => invoke<void>("delete_pack", { packId }),
  startRecording: () => invoke<void>("start_recording"),
  stopRecording: () => invoke<Transcript>("stop_recording"),
  cancelRecording: () => invoke<void>("cancel_recording"),
  level: () => invoke<number>("recording_level"),
  listInputs: () => invoke<Inputs>("list_inputs"),
  startMonitor: (device: string, gain: number) => invoke<void>("start_monitor", { device, gain }),
  stopMonitor: () => invoke<void>("stop_monitor"),
  monitorLevel: () => invoke<number>("monitor_level"),
  isRecording: () => invoke<boolean>("is_recording"),
  openPath: (path: string) => invoke<void>("open_path", { path }),
  refreshIcons: () => invoke<void>("refresh_icons"),
  saveText: (text: string) => invoke<string>("save_text", { text }),
  historyList: () => invoke<HistoryEntry[]>("history_list"),
  historyDelete: (id: string) => invoke<void>("history_delete", { id }),
  historyClear: () => invoke<number>("history_clear"),
  historyOpen: (id: string) => invoke<void>("history_open", { id }),
  historyReplay: (id: string) => invoke<HistoryEntry>("history_replay", { id }),
  historyExport: () => invoke<string>("history_export"),
  calibrateMic: () => invoke<MicReport>("calibrate_mic"),
  copyText: (text: string) => invoke<void>("copy_text", { text }),
  quickState: () => invoke<QuickState>("quick_state"),
  quickDictate: () => invoke<void>("quick_dictate"),
  setAutostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),
  autostartEnabled: () => invoke<boolean>("autostart_enabled"),
};
