use std::env;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::UnixListener;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::db::{bytes_hash, text_hash, Clip, SaveBoardDb};
use crate::paths::{daemon_sock, data_dir, now_millis, suppress_file};

const IMAGE_MIMES: &[&str] = &[
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "image/bmp",
];

const SENSITIVE_HINTS: &[&str] = &[
    "x-kde-passwordmanagerhint",
    "application/x-keepass",
    "application/x-bitwarden",
];

fn command_exists(name: &str) -> bool {
    Command::new("which")
        .arg(name)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn is_wayland() -> bool {
    env::var("WAYLAND_DISPLAY")
        .map(|v| !v.is_empty())
        .unwrap_or(false)
        || env::var("XDG_SESSION_TYPE")
            .map(|v| v == "wayland")
            .unwrap_or(false)
}

fn detect_active_app() -> Option<String> {
    if env::var("HYPRLAND_INSTANCE_SIGNATURE").is_err() {
        return None;
    }
    let out = Command::new("hyprctl")
        .args(["activewindow", "-j"])
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let cls = val
        .get("class")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| val.get("initialClass").and_then(|v| v.as_str()))?
        .trim();
    if cls.is_empty() || cls.eq_ignore_ascii_case("saveboard") {
        return None;
    }
    Some(cls.to_string())
}

pub fn set_suppress_hash(hash: &str) {
    let expires = now_millis() + 2500;
    let _ = fs::write(suppress_file(), format!("{hash} {expires}\n"));
}

fn is_suppressed(hash: &str) -> bool {
    let Ok(raw) = fs::read_to_string(suppress_file()) else {
        return false;
    };
    let mut parts = raw.split_whitespace();
    let Some(saved_hash) = parts.next() else {
        return false;
    };
    let Some(exp_str) = parts.next() else {
        return false;
    };
    let Ok(exp) = exp_str.parse::<i64>() else {
        return false;
    };
    saved_hash == hash && now_millis() < exp
}

pub fn write_clip_to_system(db: &SaveBoardDb, clip: &Clip) -> bool {
    if clip.clip_type == "image" {
        let Some(img_path) = db.image_path(clip) else {
            return false;
        };
        let Ok(bytes) = fs::read(&img_path) else {
            return false;
        };
        let hash = bytes_hash(&bytes);
        set_suppress_hash(&hash);
        let mime = clip.metadata.mime_type.as_deref().unwrap_or("image/png");
        return copy_bytes_to_clipboard(&bytes, mime);
    }

    let hash = text_hash(&clip.content);
    set_suppress_hash(&hash);
    copy_bytes_to_clipboard(clip.content.as_bytes(), "text/plain;charset=utf-8")
}

fn copy_bytes_to_clipboard(data: &[u8], mime: &str) -> bool {
    if is_wayland() && command_exists("wl-copy") {
        if let Ok(mut child) = Command::new("wl-copy")
            .args(["--type", mime])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(data);
            }
            let _ = child.wait();
            return true;
        }
    }

    if command_exists("xclip") {
        if let Ok(mut child) = Command::new("xclip")
            .args(["-selection", "clipboard", "-t", mime])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(data);
            }
            let _ = child.wait();
            return true;
        }
    }

    false
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TriggerKind {
    Text,
    Image,
}

fn read_wayland_clipboard(db: &SaveBoardDb, trigger: TriggerKind) {
    let Ok(list_out) = Command::new("wl-paste")
        .arg("--list-types")
        .stderr(Stdio::null())
        .output()
    else {
        return;
    };
    if !list_out.status.success() {
        return;
    }

    let types: Vec<String> = String::from_utf8_lossy(&list_out.stdout)
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    if types.is_empty() {
        return;
    }

    let lower: Vec<String> = types.iter().map(|t| t.to_ascii_lowercase()).collect();
    if lower
        .iter()
        .any(|t| SENSITIVE_HINTS.iter().any(|h| t.contains(h)))
    {
        return;
    }

    let image_mime = IMAGE_MIMES
        .iter()
        .copied()
        .find(|m| lower.iter().any(|t| t == m));
    let has_plain_text = lower
        .iter()
        .any(|t| t == "text/plain;charset=utf-8" || t == "text/plain" || t == "utf8_string");

    let source_app = detect_active_app();

    if let Some(mime) = image_mime {
        if !has_plain_text || trigger == TriggerKind::Image {
            if let Ok(out) = Command::new("wl-paste")
                .args(["--no-newline", "--type", mime])
                .stderr(Stdio::null())
                .output()
            {
                if out.status.success() && !out.stdout.is_empty() {
                    let hash = bytes_hash(&out.stdout);
                    if !is_suppressed(&hash) {
                        let _ = db.add_image_clip(&out.stdout, mime, source_app);
                    }
                    return;
                }
            }
        }
    }

    if has_plain_text || lower.iter().any(|t| t.starts_with("text/")) {
        let mut cmd = Command::new("wl-paste");
        cmd.arg("--no-newline");
        if lower.iter().any(|t| t == "text/plain;charset=utf-8") {
            cmd.args(["--type", "text/plain;charset=utf-8"]);
        } else if lower.iter().any(|t| t == "text/plain") {
            cmd.args(["--type", "text/plain"]);
        }
        if let Ok(out) = cmd.stderr(Stdio::null()).output() {
            if out.status.success() && !out.stdout.is_empty() {
                let text = String::from_utf8_lossy(&out.stdout).to_string();
                if !text.trim().is_empty() {
                    let hash = text_hash(&text);
                    if !is_suppressed(&hash) {
                        let _ = db.add_text_clip(&text, source_app);
                    }
                }
            }
        }
    }
}

fn wait_for_wayland_protocol() -> bool {
    for _ in 0..8 {
        if let Ok(out) = Command::new("wl-paste").arg("--list-types").output() {
            if out.status.success() {
                return true;
            }
            let stderr = String::from_utf8_lossy(&out.stderr).to_ascii_lowercase();
            if stderr.contains("nothing is copied") || stderr.contains("no selection") {
                return true;
            }
        }
        thread::sleep(Duration::from_millis(450));
    }
    false
}

pub fn run_daemon() {
    let sock_path = daemon_sock();
    // If another daemon is already alive and answering, exit quietly
    if let Ok(mut stream) = std::os::unix::net::UnixStream::connect(&sock_path) {
        let _ = stream.write_all(b"ping\n");
        let mut resp = String::new();
        let _ = stream.read_to_string(&mut resp);
        if resp.trim() == "pong" {
            return;
        }
    }
    let _ = fs::remove_file(&sock_path);

    let listener = match UnixListener::bind(&sock_path) {
        Ok(l) => l,
        Err(_) => return,
    };
    let _ = listener.set_nonblocking(true);

    let db = match SaveBoardDb::open(data_dir()) {
        Ok(db) => db,
        Err(_) => {
            let _ = fs::remove_file(&sock_path);
            return;
        }
    };

    let running = Arc::new(AtomicBool::new(true));
    let children: Arc<Mutex<Vec<Child>>> = Arc::new(Mutex::new(Vec::new()));

    // Control socket thread (ping / quit)
    {
        let running = Arc::clone(&running);
        let children = Arc::clone(&children);
        let sock_clone = sock_path.clone();
        thread::spawn(move || {
            while running.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let mut buf = [0u8; 64];
                        if let Ok(n) = stream.read(&mut buf) {
                            let cmd = String::from_utf8_lossy(&buf[..n]).trim().to_ascii_lowercase();
                            if cmd == "ping" {
                                let _ = stream.write_all(b"pong\n");
                            } else if cmd == "quit" {
                                let _ = stream.write_all(b"ok\n");
                                running.store(false, Ordering::SeqCst);
                                if let Ok(mut list) = children.lock() {
                                    for c in list.iter_mut() {
                                        let _ = c.kill();
                                    }
                                }
                                let _ = fs::remove_file(&sock_clone);
                                break;
                            }
                        }
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(80));
                    }
                    Err(_) => break,
                }
            }
        });
    }

    let use_wayland = is_wayland() && command_exists("wl-paste") && wait_for_wayland_protocol();

    if use_wayland {
        // Capture current clipboard once on startup
        read_wayland_clipboard(&db, TriggerKind::Text);

        let (tx, rx) = mpsc::channel::<TriggerKind>();

        let spawn_wl_watcher = |kind_label: &'static str, type_arg: &'static str, kind: TriggerKind| {
            let tx = tx.clone();
            let running = Arc::clone(&running);
            let children = Arc::clone(&children);
            thread::spawn(move || {
                let script = format!(
                    "cat >/dev/null; printf \"{kind_label}:%s\\n\" \"${{CLIPBOARD_STATE:-data}}\""
                );
                let mut child = match Command::new("wl-paste")
                    .args(["--type", type_arg, "--watch", "sh", "-c", &script])
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null())
                    .spawn()
                {
                    Ok(c) => c,
                    Err(_) => return,
                };

                let stdout = child.stdout.take();
                if let Ok(mut list) = children.lock() {
                    list.push(child);
                }

                if let Some(out) = stdout {
                    let reader = BufReader::new(out);
                    for line in reader.lines().flatten() {
                        if !running.load(Ordering::Relaxed) {
                            break;
                        }
                        let trimmed = line.trim();
                        if let Some((_, state)) = trimmed.split_once(':') {
                            if state == "sensitive" || state == "nil" || state == "clear" {
                                continue;
                            }
                            let _ = tx.send(kind);
                        }
                    }
                }
            });
        };

        spawn_wl_watcher("TEXT", "text", TriggerKind::Text);
        spawn_wl_watcher("IMAGE", "image", TriggerKind::Image);

        let mut pending: Option<(TriggerKind, Instant)> = None;
        while running.load(Ordering::Relaxed) {
            match rx.recv_timeout(Duration::from_millis(40)) {
                Ok(kind) => {
                    let merged = match pending {
                        Some((TriggerKind::Image, _)) => TriggerKind::Image,
                        _ => kind,
                    };
                    pending = Some((merged, Instant::now() + Duration::from_millis(65)));
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if let Some((kind, due)) = pending {
                        if Instant::now() >= due {
                            pending = None;
                            read_wayland_clipboard(&db, kind);
                        }
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    } else if command_exists("xclip") {
        // X11 fallback polling
        let mut last_hash = String::new();
        while running.load(Ordering::Relaxed) {
            if let Ok(out) = Command::new("xclip")
                .args(["-o", "-selection", "clipboard"])
                .stderr(Stdio::null())
                .output()
            {
                if out.status.success() && !out.stdout.is_empty() {
                    let text = String::from_utf8_lossy(&out.stdout).to_string();
                    if !text.trim().is_empty() {
                        let hash = text_hash(&text);
                        if hash != last_hash && !is_suppressed(&hash) {
                            last_hash = hash;
                            let _ = db.add_text_clip(&text, None);
                        }
                    }
                }
            }
            thread::sleep(Duration::from_millis(550));
        }
    }

    if let Ok(mut list) = children.lock() {
        for c in list.iter_mut() {
            let _ = c.kill();
        }
    }
    let _ = fs::remove_file(&sock_path);
}
