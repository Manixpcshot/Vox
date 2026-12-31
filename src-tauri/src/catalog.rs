//! The TinyASR language packs, as published under the official
//! `TelegramMessenger/TinyASR` Hugging Face repository.

pub struct PackDef {
    pub id: &'static str,
    pub file: &'static str,
    pub langs: &'static [&'static str],
    pub bytes: u64,
}

pub const RECOMMENDED: &str = "en-fa";

pub const PACKS: &[PackDef] = &[
    PackDef { id: "en-fa", file: "en-fa.tzf.gz", langs: &["en", "fa"], bytes: 30_111_631 },
    PackDef { id: "fa", file: "fa.tzf.gz", langs: &["fa"], bytes: 35_815_700 },
    PackDef { id: "ar", file: "ar.tzf.gz", langs: &["ar"], bytes: 31_288_207 },
    PackDef { id: "en-es-it-pt", file: "en-es-it-pt.tzf.gz", langs: &["en", "es", "it", "pt"], bytes: 32_201_841 },
    PackDef { id: "en-ru-uk", file: "en-ru-uk.tzf.gz", langs: &["en", "ru", "uk"], bytes: 33_400_935 },
    PackDef { id: "en-km", file: "en-km.tzf.gz", langs: &["en", "km"], bytes: 30_127_841 },
    PackDef { id: "fr-de", file: "fr-de.tzf.gz", langs: &["fr", "de"], bytes: 32_274_593 },
    PackDef { id: "nl-sv-no-da-is-af", file: "nl-sv-no-da-is-af.tzf.gz", langs: &["nl", "sv", "no", "da", "is", "af"], bytes: 38_278_216 },
    PackDef { id: "pl-cs-sk", file: "pl-cs-sk.tzf.gz", langs: &["pl", "cs", "sk"], bytes: 31_813_790 },
    PackDef { id: "bg-sr-hr-bs-sl-mk", file: "bg-sr-hr-bs-sl-mk.tzf.gz", langs: &["bg", "sr", "hr", "bs", "sl", "mk"], bytes: 36_792_926 },
    PackDef { id: "hi-mr-ur", file: "hi-mr-ur.tzf.gz", langs: &["hi", "mr", "ur"], bytes: 31_845_599 },
    PackDef { id: "gu-bn-pa-si-or-as", file: "gu-bn-pa-si-or-as.tzf.gz", langs: &["gu", "bn", "pa", "si", "or", "as"], bytes: 38_290_793 },
    PackDef { id: "ta-te-kn-ml", file: "ta-te-kn-ml.tzf.gz", langs: &["ta", "te", "kn", "ml"], bytes: 38_749_394 },
    PackDef { id: "tr-az", file: "tr-az.tzf.gz", langs: &["tr", "az"], bytes: 31_313_514 },
    PackDef { id: "kk-ky", file: "kk-ky.tzf.gz", langs: &["kk", "ky"], bytes: 37_766_871 },
    PackDef { id: "tt-ba", file: "tt-ba.tzf.gz", langs: &["tt", "ba"], bytes: 37_754_690 },
    PackDef { id: "hu-fi-et", file: "hu-fi-et.tzf.gz", langs: &["hu", "fi", "et"], bytes: 37_774_766 },
    PackDef { id: "lt-lv", file: "lt-lv.tzf.gz", langs: &["lt", "lv"], bytes: 36_807_639 },
    PackDef { id: "ro-sq", file: "ro-sq.tzf.gz", langs: &["ro", "sq"], bytes: 36_809_390 },
    PackDef { id: "ka-hy", file: "ka-hy.tzf.gz", langs: &["ka", "hy"], bytes: 36_813_389 },
    PackDef { id: "id-ms", file: "id-ms.tzf.gz", langs: &["id", "ms"], bytes: 31_307_751 },
    PackDef { id: "th-lo", file: "th-lo.tzf.gz", langs: &["th", "lo"], bytes: 36_804_890 },
    PackDef { id: "zh", file: "zh.tzf.gz", langs: &["zh"], bytes: 37_248_441 },
    PackDef { id: "yue", file: "yue.tzf.gz", langs: &["yue"], bytes: 39_728_127 },
    PackDef { id: "ja", file: "ja.tzf.gz", langs: &["ja"], bytes: 38_764_152 },
    PackDef { id: "ko", file: "ko.tzf.gz", langs: &["ko"], bytes: 37_771_646 },
    PackDef { id: "vi", file: "vi.tzf.gz", langs: &["vi"], bytes: 36_794_081 },
    PackDef { id: "my", file: "my.tzf.gz", langs: &["my"], bytes: 35_838_550 },
    PackDef { id: "am", file: "am.tzf.gz", langs: &["am"], bytes: 36_730_123 },
    PackDef { id: "bn", file: "bn.tzf.gz", langs: &["bn"], bytes: 35_834_382 },
    PackDef { id: "el", file: "el.tzf.gz", langs: &["el"], bytes: 35_845_004 },
    PackDef { id: "he", file: "he.tzf.gz", langs: &["he"], bytes: 37_799_563 },
    PackDef { id: "ku", file: "ku.tzf.gz", langs: &["ku"], bytes: 36_787_172 },
    PackDef { id: "mn", file: "mn.tzf.gz", langs: &["mn"], bytes: 36_715_471 },
    PackDef { id: "tg", file: "tg.tzf.gz", langs: &["tg"], bytes: 36_742_404 },
    PackDef { id: "tk", file: "tk.tzf.gz", langs: &["tk"], bytes: 36_778_359 },
    PackDef { id: "uz", file: "uz.tzf.gz", langs: &["uz"], bytes: 34_192_850 },
    PackDef { id: "be", file: "be.tzf.gz", langs: &["be"], bytes: 36_771_925 },
];

pub fn find(id: &str) -> Option<&'static PackDef> {
    PACKS.iter().find(|p| p.id == id)
}

/// Offline translation models: whisper.cpp GGML builds, quantised.
///
/// TinyASR turns speech into text but cannot translate, so live translation runs
/// on a second, small whisper model whose `translate` task writes English from
/// any source language. Files come straight from `ggerganov/whisper.cpp`.
pub struct MtDef {
    pub id: &'static str,
    pub file: &'static str,
    pub bytes: u64,
    /// "fast" or "better" — the only thing the UI has to explain.
    pub tier: &'static str,
}

pub const MT: &[MtDef] = &[
    MtDef { id: "whisper-base-q5_1", file: "ggml-base-q5_1.bin", bytes: 59_700_000, tier: "fast" },
    MtDef { id: "whisper-small-q5_1", file: "ggml-small-q5_1.bin", bytes: 190_000_000, tier: "better" },
];

pub const MT_DEFAULT: &str = "whisper-base-q5_1";

pub fn mt_find(id: &str) -> Option<&'static MtDef> {
    MT.iter().find(|m| m.id == id)
}
