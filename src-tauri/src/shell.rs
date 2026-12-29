//! Windows shell helpers.
//!
//! Explorer caches shortcut/exe icons aggressively: after an update the desktop
//! and taskbar can keep showing the previous icon even though `Vox.exe` already
//! carries the new one. `SHChangeNotify` is the documented way to make the shell
//! drop those cached images.

#[cfg(target_os = "windows")]
mod imp {
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;

    const SHCNE_ASSOCCHANGED: i32 = 0x0800_0000;
    const SHCNE_UPDATEITEM: i32 = 0x0000_2000;
    const SHCNF_IDLIST: u32 = 0x0000;
    const SHCNF_PATHW: u32 = 0x0005;

    #[link(name = "shell32")]
    extern "system" {
        fn SHChangeNotify(event: i32, flags: u32, item1: *const c_void, item2: *const c_void);
    }

    /// Drop cached shell icons, then re-read this executable's own icon.
    pub fn refresh_icon_cache() {
        unsafe {
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, std::ptr::null(), std::ptr::null());
        }
        if let Ok(exe) = std::env::current_exe() {
            let wide: Vec<u16> = OsStr::new(exe.as_os_str())
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            unsafe {
                SHChangeNotify(
                    SHCNE_UPDATEITEM,
                    SHCNF_PATHW,
                    wide.as_ptr() as *const c_void,
                    std::ptr::null(),
                );
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub use imp::refresh_icon_cache;

#[cfg(not(target_os = "windows"))]
pub fn refresh_icon_cache() {}
