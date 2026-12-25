mod color;
mod db;
mod icons;
mod paths;
mod ui;
mod watcher;

use std::env;
use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::process::{Command, Stdio};
use std::time::Duration;

use crate::paths::{daemon_sock, ui_sock};

fn send_socket(path: &std::path::Path, msg: &str) -> Option<String> {
    let mut stream = UnixStream::connect(path).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(300)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(300)));
    stream.write_all(msg.as_bytes()).ok()?;
    let mut resp = String::new();
    let _ = stream.read_to_string(&mut resp);
    Some(resp.trim().to_string())
}

fn ensure_daemon_running() {
    if send_socket(&daemon_sock(), "ping\n").as_deref() == Some("pong") {
        return;
    }
    if let Ok(exe) = env::current_exe() {
        let mut cmd = Command::new(exe);
        cmd.arg("--daemon")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        // Detach daemon into its own session so it outlives callers/terminals
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        let _ = cmd.spawn();
    }
}

fn main() {
    let arg = env::args().nth(1).unwrap_or_default();

    match arg.as_str() {
        "--daemon" | "daemon" => {
            watcher::run_daemon();
        }
        "--quit" | "quit" => {
            let _ = send_socket(&ui_sock(), "close\n");
            let _ = send_socket(&daemon_sock(), "quit\n");
        }
        "--help" | "-h" => {
            println!("SaveBoard — lightweight Rust clipboard manager for Linux");
            println!("  saveboard             Toggle floating clipboard popup");
            println!("  saveboard --daemon    Start headless background clipboard watcher");
            println!("  saveboard --quit      Stop running popup and daemon");
        }
        _ => {
            // If popup is already open, close it (toggle behavior)
            if send_socket(&ui_sock(), "close\n").as_deref() == Some("ok") {
                return;
            }
            // Guarantee background clipboard daemon is running
            ensure_daemon_running();
            // Launch lightweight Windows Win+V style popup
            ui::run_popup();
        }
    }
}
