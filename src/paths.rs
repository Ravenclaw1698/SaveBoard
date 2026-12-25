use std::env;
use std::path::PathBuf;

pub fn data_dir() -> PathBuf {
    if let Ok(xdg) = env::var("XDG_DATA_HOME") {
        if !xdg.trim().is_empty() {
            return PathBuf::from(xdg).join("saveboard");
        }
    }
    let home = env::var("HOME").unwrap_or_else(|_| "/tmp".to_string());
    PathBuf::from(home).join(".local").join("share").join("saveboard")
}

pub fn runtime_dir() -> PathBuf {
    if let Ok(rt) = env::var("XDG_RUNTIME_DIR") {
        if !rt.trim().is_empty() {
            return PathBuf::from(rt);
        }
    }
    PathBuf::from("/tmp")
}

pub fn daemon_sock() -> PathBuf {
    runtime_dir().join("saveboard-daemon.sock")
}

pub fn ui_sock() -> PathBuf {
    runtime_dir().join("saveboard-ui.sock")
}

pub fn suppress_file() -> PathBuf {
    runtime_dir().join("saveboard-suppress")
}

pub fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
