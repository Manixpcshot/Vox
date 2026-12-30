//! Post-processing of a raw transcript: spoken punctuation, the user's personal
//! dictionary, and whitespace tidying. Runs in Rust so the in-app recorder and
//! the global hotkey produce exactly the same text.

use crate::settings::Settings;

/// Words that turn into punctuation. Two-word phrases are matched first.
const SPOKEN: &[(&str, &str)] = &[
    ("full stop", "."),
    ("question mark", "?"),
    ("exclamation mark", "!"),
    ("exclamation point", "!"),
    ("new line", "\n"),
    ("new paragraph", "\n\n"),
    ("comma", ","),
    ("period", "."),
    ("colon", ":"),
    ("semicolon", ";"),
    ("dash", " - "),
    ("hyphen", "-"),
    ("علامت سؤال", "؟"),
    ("علامت تعجب", "!"),
    ("علامت سوال", "؟"),
    ("ویرگول", "،"),
    ("کاما", "،"),
    ("نقطه ویرگول", "؛"),
    ("دو نقطه", ":"),
    ("خط جدید", "\n"),
    ("پاراگراف جدید", "\n\n"),
    ("نقطه", "."),
];

fn strip_for_match(token: &str) -> String {
    token
        .trim_matches(|c: char| !c.is_alphanumeric())
        .to_lowercase()
}

fn push_symbol(out: &mut String, symbol: &str) {
    while out.ends_with(' ') {
        out.pop();
    }
    out.push_str(symbol);
    if !symbol.ends_with('\n') {
        out.push(' ');
    }
}

fn punctuation(text: &str) -> String {
    let words: Vec<&str> = text.split_whitespace().collect();
    let mut out = String::with_capacity(text.len());
    let mut index = 0;

    while index < words.len() {
        // Two-word forms ("full stop", "خط جدید") first.
        if index + 1 < words.len() {
            let pair = format!(
                "{} {}",
                strip_for_match(words[index]),
                strip_for_match(words[index + 1])
            );
            if let Some((_, symbol)) = SPOKEN.iter().find(|(key, _)| *key == pair) {
                push_symbol(&mut out, symbol);
                index += 2;
                continue;
            }
        }

        let single = strip_for_match(words[index]);
        // "نقطه" is also an ordinary Persian word ("point"), so it only ends a
        // sentence when it really is the last word of the take.
        let ambiguous_end_only = single == "نقطه";
        if ambiguous_end_only && index + 1 < words.len() {
            // fall through and keep it as a word
        } else if !single.is_empty() {
            if let Some((_, symbol)) = SPOKEN.iter().find(|(key, _)| *key == single) {
                push_symbol(&mut out, symbol);
                index += 1;
                continue;
            }
        }

        if !out.is_empty() && !out.ends_with(' ') && !out.ends_with('\n') {
            out.push(' ');
        }
        out.push_str(words[index]);
        index += 1;
    }

    out
}

fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last_space = false;
    for ch in text.chars() {
        if ch == ' ' || ch == '\t' {
            if !last_space {
                out.push(' ');
            }
            last_space = true;
            continue;
        }
        if ch == '\n' {
            while out.ends_with(' ') {
                out.pop();
            }
            last_space = false;
            out.push('\n');
            continue;
        }
        // No space in front of closing punctuation.
        if matches!(ch, '.' | ',' | '!' | '?' | ':' | ';' | '،' | '؟' | '؛' | '…') {
            while out.ends_with(' ') {
                out.pop();
            }
        }
        out.push(ch);
        last_space = false;
    }
    out.trim().to_string()
}

/// Full pipeline used by both the in-app recorder and quick dictation.
pub fn apply(text: &str, settings: &Settings) -> String {
    let mut out = text.trim().to_string();
    if out.is_empty() {
        return out;
    }
    if settings.voice_punct {
        out = punctuation(&out);
    }
    for rule in &settings.dictionary {
        let from = rule.from.trim();
        if from.is_empty() {
            continue;
        }
        out = out.replace(from, rule.to.as_str());
    }
    tidy(&out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spoken_commas_become_marks() {
        assert_eq!(tidy(&punctuation("hello comma world period")), "hello, world.");
    }

    #[test]
    fn persian_marks() {
        assert_eq!(tidy(&punctuation("سلام ویرگول خوبی نقطه")), "سلام، خوبی.");
    }

    #[test]
    fn new_lines() {
        assert_eq!(tidy(&punctuation("first new line second")), "first\nsecond");
    }

    #[test]
    fn tidy_closes_gaps() {
        assert_eq!(tidy("hello , world !"), "hello, world!");
    }
}
