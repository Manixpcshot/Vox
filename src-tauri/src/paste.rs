//! Text injection for global-hotkey dictation.
//!
//! Preferred path is clipboard + `Ctrl+V` (survives long and RTL text, and works
//! in every Windows app); the previous clipboard text is put back afterwards.
//! Unicode `SendInput` typing is the fallback for apps that ignore paste.

#[cfg(target_os = "windows")]
mod imp {
    use std::ffi::c_void;
    use std::time::Duration;

    use windows_sys::Win32::Foundation::{HGLOBAL, HWND};
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard, SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, VK_BACK, VK_CONTROL, VK_V,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetForegroundWindow};

    const CF_UNICODETEXT: u32 = 13;

    /// HWND of the window the user is typing in, as an opaque integer.
    pub fn foreground() -> isize {
        unsafe { GetForegroundWindow() as isize }
    }

    pub fn focus(hwnd: isize) -> bool {
        if hwnd == 0 {
            return false;
        }
        unsafe { SetForegroundWindow(hwnd as HWND) != 0 }
    }

    fn open() -> bool {
        for _ in 0..12 {
            if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    pub fn read_text() -> Option<String> {
        if !open() {
            return None;
        }
        let mut out = None;
        unsafe {
            let handle = GetClipboardData(CF_UNICODETEXT);
            if !handle.is_null() {
                let ptr = GlobalLock(handle as HGLOBAL) as *const u16;
                if !ptr.is_null() {
                    let mut len = 0usize;
                    while *ptr.add(len) != 0 && len < 4_000_000 {
                        len += 1;
                    }
                    let slice = std::slice::from_raw_parts(ptr, len);
                    out = Some(String::from_utf16_lossy(slice));
                    GlobalUnlock(handle as HGLOBAL);
                }
            }
            CloseClipboard();
        }
        out
    }

    pub fn write_text(text: &str) -> bool {
        if !open() {
            return false;
        }
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let mut ok = false;
        unsafe {
            EmptyClipboard();
            let bytes = wide.len() * std::mem::size_of::<u16>();
            let handle = GlobalAlloc(GMEM_MOVEABLE, bytes);
            if !handle.is_null() {
                let ptr = GlobalLock(handle) as *mut u16;
                if !ptr.is_null() {
                    std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
                    GlobalUnlock(handle);
                    // On success the clipboard owns the handle.
                    ok = !SetClipboardData(CF_UNICODETEXT, handle).is_null();
                }
            }
            CloseClipboard();
        }
        ok
    }

    fn send(input: INPUT) {
        unsafe {
            SendInput(1, &input, std::mem::size_of::<INPUT>() as i32);
        }
    }

    /// Press backspace `count` times, in one batch: dictation undo has to feel
    /// instant even for a long sentence (per-key sleeps would take seconds).
    pub fn backspace(count: usize) {
        let count = count.clamp(1, 4_000);
        let mut events: Vec<INPUT> = Vec::with_capacity(count * 2);
        for _ in 0..count {
            for up in [false, true] {
                events.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VK_BACK,
                            wScan: 0,
                            dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                });
            }
        }
        unsafe {
            SendInput(
                events.len() as u32,
                events.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            );
        }
    }

    fn key(vk: u16, up: bool) {
        let flags: KEYBD_EVENT_FLAGS = if up { KEYEVENTF_KEYUP } else { 0 };
        send(INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        });
        std::thread::sleep(Duration::from_millis(6));
    }

    /// Type the text as Unicode keystrokes (works where paste is blocked).
    pub fn type_text(text: &str) {
        for unit in text.encode_utf16() {
            send(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: 0,
                        wScan: unit,
                        dwFlags: KEYEVENTF_UNICODE,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            });
        }
    }

    /// Put `text` on the clipboard, press Ctrl+V, then restore the old clipboard.
    pub fn paste(text: &str) -> Result<(), String> {
        let previous = read_text();
        if !write_text(text) {
            type_text(text);
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(40));
        key(VK_CONTROL, false);
        key(VK_V, false);
        key(VK_V, true);
        key(VK_CONTROL, true);
        std::thread::sleep(Duration::from_millis(220));
        if previous.is_some() {
            write_text(previous.as_deref().unwrap_or(""));
        }
        Ok(())
    }

    #[allow(dead_code)]
    fn _assert_send(_p: *mut c_void) {}
}

#[cfg(not(target_os = "windows"))]
mod imp {
    pub fn foreground() -> isize {
        0
    }
    pub fn focus(_hwnd: isize) -> bool {
        false
    }
    pub fn read_text() -> Option<String> {
        None
    }
    pub fn write_text(_text: &str) -> bool {
        false
    }
    pub fn type_text(_text: &str) {}
    pub fn backspace(_count: usize) {}
    pub fn paste(text: &str) -> Result<(), String> {
        let _ = text;
        Err("err/paste".to_string())
    }
}

pub use imp::{backspace, focus, foreground, paste, read_text, type_text, write_text};
