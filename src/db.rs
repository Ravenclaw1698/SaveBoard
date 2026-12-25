use std::fs;
use std::path::{Path, PathBuf};

use image::imageops::FilterType;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::color::{parse_color, ColorMetadata};
use crate::paths::now_millis;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipMetadata {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub char_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub word_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url_protocol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<ColorMetadata>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_size: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumb_file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_app: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Clip {
    pub id: i64,
    pub clip_type: String,
    pub content: String,
    pub preview: String,
    pub metadata: ClipMetadata,
    pub is_pinned: bool,
    #[allow(dead_code)]
    pub copy_count: i64,
}

pub struct SaveBoardDb {
    conn: Connection,
    pub images_dir: PathBuf,
    pub thumbs_dir: PathBuf,
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    let bytes = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn text_hash(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"text:");
    hasher.update(content.as_bytes());
    let bytes = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn bytes_hash(data: &[u8]) -> String {
    sha256_hex(data)
}

fn make_preview(content: &str) -> String {
    let mut out = String::new();
    let mut prev_ws = false;
    for ch in content.trim().chars() {
        if ch == '\r' {
            continue;
        }
        if ch == '\n' {
            if !prev_ws {
                out.push_str(" ↵ ");
                prev_ws = true;
            }
        } else if ch.is_whitespace() {
            if !prev_ws {
                out.push(' ');
                prev_ws = true;
            }
        } else {
            out.push(ch);
            prev_ws = false;
        }
        if out.chars().count() >= 180 {
            out.push('…');
            break;
        }
    }
    out.trim().to_string()
}

fn detect_code_language(text: &str) -> Option<&'static str> {
    let t = text.trim();
    if t.len() < 6 {
        return None;
    }

    if (t.starts_with('{') && t.ends_with('}')) || (t.starts_with('[') && t.ends_with(']')) {
        if serde_json::from_str::<serde_json::Value>(t).is_ok() {
            return Some("json");
        }
    }

    let first_word = t.split_whitespace().next().unwrap_or("");
    let shell_cmds = [
        "sudo", "dnf", "apt", "pacman", "flatpak", "systemctl", "hyprctl", "wl-copy", "wl-paste",
        "git", "docker", "podman", "cargo", "rustc", "npm", "python3", "curl", "wget", "ssh",
        "chmod", "mkdir", "rm", "cp", "mv", "grep", "rg", "tar", "export",
    ];
    if t.starts_with("#!/") || (shell_cmds.contains(&first_word) && t.contains(' ')) {
        return Some("bash");
    }

    let upper = t.to_ascii_uppercase();
    if upper.starts_with("SELECT ")
        || upper.starts_with("INSERT INTO ")
        || upper.starts_with("UPDATE ")
        || upper.starts_with("DELETE FROM ")
        || upper.starts_with("CREATE TABLE ")
    {
        return Some("sql");
    }

    if t.contains("fn ") && (t.contains("->") || t.contains("let ") || t.contains("pub ")) {
        return Some("rust");
    }
    if t.starts_with("def ") || t.starts_with("import ") || t.starts_with("from ") {
        return Some("python");
    }
    if t.contains("const ") && (t.contains("=>") || t.contains("function ")) {
        return Some("javascript");
    }
    if t.starts_with("<!DOCTYPE") || (t.starts_with('<') && t.ends_with('>') && t.contains("</")) {
        return Some("html");
    }

    let lines: Vec<&str> = t.lines().collect();
    if lines.len() >= 2 {
        let code_chars = t
            .chars()
            .filter(|c| matches!(c, '{' | '}' | ';' | '(' | ')' | '=' | '[' | ']'))
            .count();
        let indented = lines
            .iter()
            .filter(|l| l.starts_with("  ") || l.starts_with('\t'))
            .count();
        if code_chars >= 4 && indented >= 1 {
            return Some("code");
        }
    }

    None
}

fn classify_text(raw: &str, source_app: Option<String>) -> (&'static str, String, ClipMetadata) {
    let trimmed = raw.trim();
    let mut meta = ClipMetadata {
        char_count: Some(raw.chars().count()),
        word_count: Some(trimmed.split_whitespace().count()),
        line_count: Some(raw.lines().count().max(1)),
        source_app,
        ..Default::default()
    };

    if let Some(col) = parse_color(trimmed) {
        let preview = col.hex.clone();
        meta.color = Some(col);
        return ("color", preview, meta);
    }

    if !trimmed.contains(char::is_whitespace)
        && (trimmed.starts_with("http://") || trimmed.starts_with("https://"))
    {
        if let Some((proto, rest)) = trimmed.split_once("://") {
            let host = rest.split('/').next().unwrap_or("");
            if host.contains('.') && host.len() >= 3 {
                meta.domain = Some(host.trim_start_matches("www.").to_string());
                meta.url_protocol = Some(proto.to_string());
                return ("link", rest.to_string(), meta);
            }
        }
    }

    if let Some(lang) = detect_code_language(raw) {
        meta.language = Some(lang.to_string());
        return ("code", make_preview(raw), meta);
    }

    ("text", make_preview(raw), meta)
}

impl SaveBoardDb {
    pub fn open(data_dir: PathBuf) -> rusqlite::Result<Self> {
        let images_dir = data_dir.join("images");
        let thumbs_dir = data_dir.join("thumbs");
        let _ = fs::create_dir_all(&images_dir);
        let _ = fs::create_dir_all(&thumbs_dir);

        let db_path = data_dir.join("saveboard.db");
        let conn = Connection::open(db_path)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 3000;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS boards (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                color TEXT NOT NULL DEFAULT '#6366f1',
                icon TEXT NOT NULL DEFAULT 'folder',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS clips (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                hash TEXT NOT NULL UNIQUE,
                type TEXT NOT NULL,
                content TEXT NOT NULL,
                preview TEXT NOT NULL,
                metadata TEXT NOT NULL DEFAULT '{}',
                is_pinned INTEGER NOT NULL DEFAULT 0,
                board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL,
                copy_count INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_clips_updated ON clips(is_pinned DESC, updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_clips_type ON clips(type);
            CREATE INDEX IF NOT EXISTS idx_clips_board ON clips(board_id);

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            ",
        )?;

        Ok(Self {
            conn,
            images_dir,
            thumbs_dir,
        })
    }

    fn map_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Clip> {
        let meta_str: String = row.get(5)?;
        let metadata = serde_json::from_str(&meta_str).unwrap_or_default();
        Ok(Clip {
            id: row.get(0)?,
            clip_type: row.get(2)?,
            content: row.get(3)?,
            preview: row.get(4)?,
            metadata,
            is_pinned: row.get::<_, i64>(6)? == 1,
            copy_count: row.get(8)?,
        })
    }

    pub fn max_history(&self) -> usize {
        self.conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'maxHistory'",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(500)
            .clamp(50, 5000)
    }

    pub fn add_text_clip(&self, raw: &str, source_app: Option<String>) -> rusqlite::Result<bool> {
        if raw.trim().is_empty() {
            return Ok(false);
        }
        let hash = text_hash(raw);
        let now = now_millis();

        let existing_id: Option<i64> = self
            .conn
            .query_row("SELECT id FROM clips WHERE hash = ?1", params![hash], |r| {
                r.get(0)
            })
            .optional()?;

        if let Some(id) = existing_id {
            self.conn.execute(
                "UPDATE clips SET updated_at = ?1, copy_count = copy_count + 1 WHERE id = ?2",
                params![now, id],
            )?;
            return Ok(false);
        }

        let (clip_type, preview, meta) = classify_text(raw, source_app);
        let meta_json = serde_json::to_string(&meta).unwrap_or_else(|_| "{}".to_string());

        self.conn.execute(
            "INSERT INTO clips (hash, type, content, preview, metadata, is_pinned, board_id, copy_count, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, NULL, 1, ?6, ?6)",
            params![hash, clip_type, raw, preview, meta_json, now],
        )?;

        self.prune_history()?;
        Ok(true)
    }

    pub fn add_image_clip(
        &self,
        bytes: &[u8],
        mime_type: &str,
        source_app: Option<String>,
    ) -> rusqlite::Result<bool> {
        if bytes.is_empty() {
            return Ok(false);
        }
        let hash = bytes_hash(bytes);
        let now = now_millis();

        let existing_id: Option<i64> = self
            .conn
            .query_row("SELECT id FROM clips WHERE hash = ?1", params![hash], |r| {
                r.get(0)
            })
            .optional()?;

        if let Some(id) = existing_id {
            self.conn.execute(
                "UPDATE clips SET updated_at = ?1, copy_count = copy_count + 1 WHERE id = ?2",
                params![now, id],
            )?;
            return Ok(false);
        }

        let decoded = match image::load_from_memory(bytes) {
            Ok(img) => img,
            Err(_) => return Ok(false),
        };

        let width = decoded.width();
        let height = decoded.height();
        let ext = match mime_type {
            "image/jpeg" => "jpg",
            "image/webp" => "webp",
            "image/gif" => "gif",
            _ => "png",
        };

        let prefix = &hash[..20];
        let image_file = format!("{prefix}.{ext}");
        let thumb_file = format!("{prefix}_thumb.png");

        let image_path = self.images_dir.join(&image_file);
        let thumb_path = self.thumbs_dir.join(&thumb_file);

        if fs::write(&image_path, bytes).is_err() {
            return Ok(false);
        }

        let thumb = if width > 360 || height > 360 {
            decoded.resize(360, 360, FilterType::Triangle)
        } else {
            decoded
        };
        let _ = thumb.save(&thumb_path);

        let label = format!("Image {width}×{height}");
        let meta = ClipMetadata {
            width: Some(width),
            height: Some(height),
            file_size: Some(bytes.len()),
            mime_type: Some(mime_type.to_string()),
            image_file: Some(image_file),
            thumb_file: Some(thumb_file),
            source_app,
            ..Default::default()
        };
        let meta_json = serde_json::to_string(&meta).unwrap_or_else(|_| "{}".to_string());

        self.conn.execute(
            "INSERT INTO clips (hash, type, content, preview, metadata, is_pinned, board_id, copy_count, created_at, updated_at)
             VALUES (?1, 'image', ?2, ?2, ?3, 0, NULL, 1, ?4, ?4)",
            params![hash, label, meta_json, now],
        )?;

        self.prune_history()?;
        Ok(true)
    }

    pub fn get_clips(&self, search: &str, limit: usize) -> rusqlite::Result<Vec<Clip>> {
        let tokens: Vec<String> = search
            .trim()
            .split_whitespace()
            .take(6)
            .map(|t| format!("%{t}%"))
            .collect();

        let mut sql = String::from(
            "SELECT id, hash, type, content, preview, metadata, is_pinned, board_id, copy_count, created_at, updated_at FROM clips",
        );

        let mut bind_values: Vec<rusqlite::types::Value> = Vec::new();
        if !tokens.is_empty() {
            sql.push_str(" WHERE ");
            for (i, tok) in tokens.iter().enumerate() {
                if i > 0 {
                    sql.push_str(" AND ");
                }
                sql.push_str("(content LIKE ? OR preview LIKE ? OR metadata LIKE ? OR type LIKE ?)");
                for _ in 0..4 {
                    bind_values.push(rusqlite::types::Value::Text(tok.clone()));
                }
            }
        }
        sql.push_str(" ORDER BY is_pinned DESC, updated_at DESC, id DESC LIMIT ?");
        bind_values.push(rusqlite::types::Value::Integer(limit.clamp(1, 500) as i64));

        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(bind_values), Self::map_row)?;
        let mut out = Vec::new();
        for r in rows {
            if let Ok(c) = r {
                out.push(c);
            }
        }
        Ok(out)
    }

    pub fn latest_timestamp(&self) -> i64 {
        self.conn
            .query_row("SELECT COALESCE(MAX(updated_at), 0) FROM clips", [], |r| {
                r.get(0)
            })
            .unwrap_or(0)
    }

    pub fn mark_copied(&self, id: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE clips SET copy_count = copy_count + 1, updated_at = ?1 WHERE id = ?2",
            params![now_millis(), id],
        )?;
        Ok(())
    }

    pub fn toggle_pin(&self, id: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE clips SET is_pinned = CASE WHEN is_pinned = 1 THEN 0 ELSE 1 END WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }

    pub fn delete_clip(&self, id: i64) -> rusqlite::Result<()> {
        if let Some(clip) = self.get_clip_by_id(id)? {
            self.conn.execute("DELETE FROM clips WHERE id = ?1", params![id])?;
            self.cleanup_assets(&clip);
        }
        Ok(())
    }

    pub fn clear_unpinned(&self) -> rusqlite::Result<usize> {
        let mut stmt = self.conn.prepare(
            "SELECT id, hash, type, content, preview, metadata, is_pinned, board_id, copy_count, created_at, updated_at
             FROM clips WHERE is_pinned = 0",
        )?;
        let rows = stmt.query_map([], Self::map_row)?;
        for r in rows.flatten() {
            self.cleanup_assets(&r);
        }
        let changed = self
            .conn
            .execute("DELETE FROM clips WHERE is_pinned = 0", [])?;
        Ok(changed)
    }

    pub fn get_clip_by_id(&self, id: i64) -> rusqlite::Result<Option<Clip>> {
        self.conn
            .query_row(
                "SELECT id, hash, type, content, preview, metadata, is_pinned, board_id, copy_count, created_at, updated_at
                 FROM clips WHERE id = ?1",
                params![id],
                Self::map_row,
            )
            .optional()
    }

    pub fn image_path(&self, clip: &Clip) -> Option<PathBuf> {
        let fname = clip.metadata.image_file.as_deref()?;
        let safe = Path::new(fname).file_name()?;
        let full = self.images_dir.join(safe);
        full.exists().then_some(full)
    }

    pub fn thumb_path(&self, clip: &Clip) -> Option<PathBuf> {
        let fname = clip.metadata.thumb_file.as_deref()?;
        let safe = Path::new(fname).file_name()?;
        let full = self.thumbs_dir.join(safe);
        if full.exists() {
            return Some(full);
        }
        self.image_path(clip)
    }

    fn prune_history(&self) -> rusqlite::Result<()> {
        let limit = self.max_history() as i64;
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM clips WHERE is_pinned = 0 AND board_id IS NULL",
            [],
            |r| r.get(0),
        )?;
        if count <= limit {
            return Ok(());
        }
        let overflow = count - limit;
        let mut stmt = self.conn.prepare(
            "SELECT id, hash, type, content, preview, metadata, is_pinned, board_id, copy_count, created_at, updated_at
             FROM clips WHERE is_pinned = 0 AND board_id IS NULL
             ORDER BY updated_at ASC LIMIT ?1",
        )?;
        let stale: Vec<Clip> = stmt
            .query_map(params![overflow], Self::map_row)?
            .flatten()
            .collect();
        for clip in stale {
            let _ = self.conn.execute("DELETE FROM clips WHERE id = ?1", params![clip.id]);
            self.cleanup_assets(&clip);
        }
        Ok(())
    }

    fn cleanup_assets(&self, clip: &Clip) {
        if clip.clip_type != "image" {
            return;
        }
        if let Some(f) = clip.metadata.image_file.as_deref() {
            if let Some(safe) = Path::new(f).file_name() {
                let _ = fs::remove_file(self.images_dir.join(safe));
            }
        }
        if let Some(f) = clip.metadata.thumb_file.as_deref() {
            if let Some(safe) = Path::new(f).file_name() {
                let _ = fs::remove_file(self.thumbs_dir.join(safe));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crud_and_dedup() {
        let tmp = std::env::temp_dir().join(format!("saveboard-test-{}", now_millis()));
        let db = SaveBoardDb::open(tmp.clone()).unwrap();

        assert!(db.add_text_clip("hello fedora", Some("kitty".into())).unwrap());
        assert!(!db.add_text_clip("hello fedora", Some("kitty".into())).unwrap());
        assert!(db.add_text_clip("#6366f1", None).unwrap());
        assert!(db.add_text_clip("https://fedoraproject.org", None).unwrap());

        let clips = db.get_clips("", 50).unwrap();
        assert_eq!(clips.len(), 3);
        assert_eq!(clips[0].clip_type, "link");
        assert_eq!(clips[1].clip_type, "color");
        assert_eq!(clips[2].copy_count, 2);

        db.toggle_pin(clips[2].id).unwrap();
        let removed = db.clear_unpinned().unwrap();
        assert_eq!(removed, 2);
        assert_eq!(db.get_clips("", 50).unwrap().len(), 1);

        let _ = fs::remove_dir_all(tmp);
    }
}
