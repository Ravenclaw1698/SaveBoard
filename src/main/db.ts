import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { nativeImage } from 'electron';
import { classifyTextClip } from './classifier';
import type {
  AppSettings,
  Board,
  BoardIconName,
  Clip,
  ClipCounts,
  ClipMetadata,
  ClipQuery,
  ClipType,
} from '../shared/types';

interface ClipRow {
  id: number;
  hash: string;
  type: ClipType;
  content: string;
  preview: string;
  metadata: string;
  is_pinned: number;
  board_id: number | null;
  copy_count: number;
  created_at: number;
  updated_at: number;
}

interface BoardRow {
  id: number;
  name: string;
  color: string;
  icon: BoardIconName;
  sort_order: number;
  clip_count: number;
  created_at: number;
}

const DEFAULT_SETTINGS: AppSettings = {
  maxHistory: 500,
  capturePaused: false,
  autoHideOnCopy: true,
  blurHide: true,
};

export class SaveBoardDatabase {
  private db: DatabaseSync;
  public readonly dataDir: string;
  public readonly imagesDir: string;
  public readonly thumbsDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.imagesDir = path.join(dataDir, 'images');
    this.thumbsDir = path.join(dataDir, 'thumbs');

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.imagesDir, { recursive: true });
    fs.mkdirSync(this.thumbsDir, { recursive: true });

    const dbPath = path.join(this.dataDir, 'saveboard.db');
    this.db = new DatabaseSync(dbPath);
    this.initialize();
  }

  private initialize(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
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
    `);

    // Seed starter boards on first launch
    const boardCountRow = this.db.prepare('SELECT COUNT(*) as cnt FROM boards').get() as {
      cnt: number;
    };
    const seededSetting = this.db
      .prepare("SELECT value FROM settings WHERE key = '_seeded_boards'")
      .get() as { value: string } | undefined;

    if (boardCountRow.cnt === 0 && !seededSetting) {
      const now = Date.now();
      const insertBoard = this.db.prepare(
        'INSERT OR IGNORE INTO boards (name, color, icon, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
      );
      insertBoard.run('Work', '#3b82f6', 'briefcase', 1, now);
      insertBoard.run('Snippets', '#10b981', 'code', 2, now);
      insertBoard.run('Design', '#ec4899', 'palette', 3, now);
      this.db
        .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('_seeded_boards', '1')")
        .run();
    }
  }

  private mapClip(row: ClipRow): Clip {
    let metadata: ClipMetadata = {};
    try {
      metadata = JSON.parse(row.metadata) as ClipMetadata;
    } catch {
      metadata = {};
    }
    return {
      id: row.id,
      hash: row.hash,
      type: row.type,
      content: row.content,
      preview: row.preview,
      metadata,
      isPinned: row.is_pinned === 1,
      boardId: row.board_id,
      copyCount: row.copy_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapBoard(row: BoardRow): Board {
    return {
      id: row.id,
      name: row.name,
      color: row.color,
      icon: row.icon,
      sortOrder: row.sort_order,
      clipCount: row.clip_count ?? 0,
      createdAt: row.created_at,
    };
  }

  public addTextClip(rawContent: string, sourceApp?: string): { clip: Clip; isNew: boolean } | null {
    if (!rawContent || rawContent.trim().length === 0) return null;

    const hash = crypto.createHash('sha256').update(`text:${rawContent}`).digest('hex');
    const now = Date.now();

    const existing = this.db.prepare('SELECT * FROM clips WHERE hash = ?').get(hash) as
      | ClipRow
      | undefined;

    if (existing) {
      this.db
        .prepare('UPDATE clips SET updated_at = ?, copy_count = copy_count + 1 WHERE id = ?')
        .run(now, existing.id);
      const updated = this.db
        .prepare('SELECT * FROM clips WHERE id = ?')
        .get(existing.id) as unknown as ClipRow;
      return { clip: this.mapClip(updated), isNew: false };
    }

    const classified = classifyTextClip(rawContent, sourceApp);
    const result = this.db
      .prepare(
        `INSERT INTO clips (hash, type, content, preview, metadata, is_pinned, board_id, copy_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, 1, ?, ?)`
      )
      .run(
        hash,
        classified.type,
        rawContent,
        classified.preview,
        JSON.stringify(classified.metadata),
        now,
        now
      );

    this.pruneHistory();
    const inserted = this.db
      .prepare('SELECT * FROM clips WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as unknown as ClipRow;
    return { clip: this.mapClip(inserted), isNew: true };
  }

  public addImageClip(
    buffer: Buffer,
    mimeType = 'image/png',
    sourceApp?: string
  ): { clip: Clip; isNew: boolean } | null {
    if (!buffer || buffer.length === 0) return null;

    const hash = crypto.createHash('sha256').update(buffer).digest('hex');
    const now = Date.now();

    const existing = this.db.prepare('SELECT * FROM clips WHERE hash = ?').get(hash) as
      | ClipRow
      | undefined;

    if (existing) {
      this.db
        .prepare('UPDATE clips SET updated_at = ?, copy_count = copy_count + 1 WHERE id = ?')
        .run(now, existing.id);
      const updated = this.db
        .prepare('SELECT * FROM clips WHERE id = ?')
        .get(existing.id) as unknown as ClipRow;
      return { clip: this.mapClip(updated), isNew: false };
    }

    const img = nativeImage.createFromBuffer(buffer);
    if (img.isEmpty()) return null;

    const size = img.getSize();
    const ext =
      mimeType === 'image/jpeg'
        ? 'jpg'
        : mimeType === 'image/webp'
          ? 'webp'
          : mimeType === 'image/gif'
            ? 'gif'
            : 'png';

    const imageFile = `${hash.slice(0, 20)}.${ext}`;
    const thumbFile = `${hash.slice(0, 20)}_thumb.png`;
    const imagePath = path.join(this.imagesDir, imageFile);
    const thumbPath = path.join(this.thumbsDir, thumbFile);

    // Save original image bytes (or PNG fallback)
    if (ext === 'png' || ext === 'jpg' || ext === 'webp' || ext === 'gif') {
      fs.writeFileSync(imagePath, buffer);
    } else {
      fs.writeFileSync(imagePath, img.toPNG());
    }

    // Generate crisp thumbnail for fast list rendering
    const thumbWidth = Math.min(size.width || 320, 360);
    const thumbImage = img.resize({ width: thumbWidth, quality: 'good' });
    fs.writeFileSync(thumbPath, thumbImage.toPNG());

    const label = `Image ${size.width}×${size.height}`;
    const metadata: ClipMetadata = {
      width: size.width,
      height: size.height,
      fileSize: buffer.length,
      mimeType,
      imageFile,
      thumbFile,
      ...(sourceApp ? { sourceApp } : {}),
    };

    const result = this.db
      .prepare(
        `INSERT INTO clips (hash, type, content, preview, metadata, is_pinned, board_id, copy_count, created_at, updated_at)
         VALUES (?, 'image', ?, ?, ?, 0, NULL, 1, ?, ?)`
      )
      .run(hash, label, label, JSON.stringify(metadata), now, now);

    this.pruneHistory();
    const inserted = this.db
      .prepare('SELECT * FROM clips WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as unknown as ClipRow;
    return { clip: this.mapClip(inserted), isNew: true };
  }

  public getClips(query: ClipQuery = {}): Clip[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (query.boardId === 'pinned') {
      clauses.push('is_pinned = 1');
    } else if (typeof query.boardId === 'number') {
      clauses.push('board_id = ?');
      params.push(query.boardId);
    }

    if (query.type && query.type !== 'all') {
      clauses.push('type = ?');
      params.push(query.type);
    }

    if (query.search && query.search.trim().length > 0) {
      const tokens = query.search
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 6);
      for (const token of tokens) {
        const like = `%${token}%`;
        clauses.push('(content LIKE ? OR preview LIKE ? OR metadata LIKE ? OR type LIKE ?)');
        params.push(like, like, like, like);
      }
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(query.limit ?? 300, 1), 1000);

    const rows = this.db
      .prepare(
        `SELECT * FROM clips ${whereSql} ORDER BY is_pinned DESC, updated_at DESC LIMIT ?`
      )
      .all(...params, limit) as unknown as ClipRow[];

    return rows.map((r) => this.mapClip(r));
  }

  public getClipById(id: number): Clip | null {
    const row = this.db.prepare('SELECT * FROM clips WHERE id = ?').get(id) as ClipRow | undefined;
    return row ? this.mapClip(row) : null;
  }

  public getCounts(): ClipCounts {
    const allRow = this.db.prepare('SELECT COUNT(*) as cnt FROM clips').get() as { cnt: number };
    const pinnedRow = this.db
      .prepare('SELECT COUNT(*) as cnt FROM clips WHERE is_pinned = 1')
      .get() as { cnt: number };
    const typeRows = this.db
      .prepare('SELECT type, COUNT(*) as cnt FROM clips GROUP BY type')
      .all() as unknown as Array<{ type: ClipType; cnt: number }>;

    const byType: Record<ClipType, number> = {
      text: 0,
      link: 0,
      color: 0,
      code: 0,
      image: 0,
    };
    for (const row of typeRows) {
      if (row.type in byType) {
        byType[row.type] = row.cnt;
      }
    }

    return {
      all: allRow.cnt,
      pinned: pinnedRow.cnt,
      byType,
    };
  }

  public markCopied(id: number): void {
    this.db
      .prepare('UPDATE clips SET copy_count = copy_count + 1, updated_at = ? WHERE id = ?')
      .run(Date.now(), id);
  }

  public togglePin(id: number): Clip | null {
    const row = this.db.prepare('SELECT * FROM clips WHERE id = ?').get(id) as ClipRow | undefined;
    if (!row) return null;
    const nextPinned = row.is_pinned === 1 ? 0 : 1;
    this.db.prepare('UPDATE clips SET is_pinned = ? WHERE id = ?').run(nextPinned, id);
    return this.getClipById(id);
  }

  public moveClipToBoard(id: number, boardId: number | null): Clip | null {
    const row = this.db.prepare('SELECT * FROM clips WHERE id = ?').get(id) as ClipRow | undefined;
    if (!row) return null;
    this.db.prepare('UPDATE clips SET board_id = ? WHERE id = ?').run(boardId, id);
    return this.getClipById(id);
  }

  public updateClipContent(id: number, newContent: string): Clip | null {
    const existing = this.getClipById(id);
    if (!existing) return null;

    if (existing.type === 'image') {
      const label = newContent.trim() || `Image ${existing.metadata.width ?? 0}×${existing.metadata.height ?? 0}`;
      this.db
        .prepare('UPDATE clips SET content = ?, preview = ?, updated_at = ? WHERE id = ?')
        .run(label, label, Date.now(), id);
      return this.getClipById(id);
    }

    const classified = classifyTextClip(newContent, existing.metadata.sourceApp);
    const newHash = crypto.createHash('sha256').update(`text:${newContent}`).digest('hex');

    // If edited text collides with another clip's hash, keep a unique salted hash for the edited record
    const conflict = this.db
      .prepare('SELECT id FROM clips WHERE hash = ? AND id != ?')
      .get(newHash, id) as { id: number } | undefined;
    const finalHash = conflict ? `${newHash}:${id}` : newHash;

    this.db
      .prepare(
        'UPDATE clips SET hash = ?, type = ?, content = ?, preview = ?, metadata = ?, updated_at = ? WHERE id = ?'
      )
      .run(
        finalHash,
        classified.type,
        newContent,
        classified.preview,
        JSON.stringify(classified.metadata),
        Date.now(),
        id
      );

    return this.getClipById(id);
  }

  public deleteClip(id: number): boolean {
    const clip = this.getClipById(id);
    if (!clip) return false;
    this.db.prepare('DELETE FROM clips WHERE id = ?').run(id);
    this.cleanupImageAssets(clip);
    return true;
  }

  public clearHistory(keepPinned = true): number {
    const targets = (
      keepPinned
        ? this.db.prepare('SELECT * FROM clips WHERE is_pinned = 0 AND board_id IS NULL').all()
        : this.db.prepare('SELECT * FROM clips').all()
    ) as unknown as ClipRow[];

    for (const row of targets) {
      this.cleanupImageAssets(this.mapClip(row));
    }

    const res = keepPinned
      ? this.db.prepare('DELETE FROM clips WHERE is_pinned = 0 AND board_id IS NULL').run()
      : this.db.prepare('DELETE FROM clips').run();

    return Number(res.changes);
  }

  private pruneHistory(): void {
    const { maxHistory } = this.getSettings();
    const unpinnedCount = (
      this.db
        .prepare('SELECT COUNT(*) as cnt FROM clips WHERE is_pinned = 0 AND board_id IS NULL')
        .get() as { cnt: number }
    ).cnt;

    if (unpinnedCount <= maxHistory) return;

    const overflow = unpinnedCount - maxHistory;
    const staleRows = this.db
      .prepare(
        `SELECT * FROM clips
         WHERE is_pinned = 0 AND board_id IS NULL
         ORDER BY updated_at ASC
         LIMIT ?`
      )
      .all(overflow) as unknown as ClipRow[];

    const delStmt = this.db.prepare('DELETE FROM clips WHERE id = ?');
    for (const row of staleRows) {
      delStmt.run(row.id);
      this.cleanupImageAssets(this.mapClip(row));
    }
  }

  private cleanupImageAssets(clip: Clip): void {
    if (clip.type !== 'image') return;
    if (clip.metadata.imageFile) {
      const fullPath = path.join(this.imagesDir, path.basename(clip.metadata.imageFile));
      fs.rmSync(fullPath, { force: true });
    }
    if (clip.metadata.thumbFile) {
      const thumbPath = path.join(this.thumbsDir, path.basename(clip.metadata.thumbFile));
      fs.rmSync(thumbPath, { force: true });
    }
  }

  public getImagePath(clip: Clip): string | null {
    if (!clip.metadata.imageFile) return null;
    const full = path.join(this.imagesDir, path.basename(clip.metadata.imageFile));
    return fs.existsSync(full) ? full : null;
  }

  // --- Boards ---

  public getBoards(): Board[] {
    const rows = this.db
      .prepare(
        `SELECT b.*, COUNT(c.id) as clip_count
         FROM boards b
         LEFT JOIN clips c ON c.board_id = b.id
         GROUP BY b.id
         ORDER BY b.sort_order ASC, b.created_at ASC`
      )
      .all() as unknown as BoardRow[];
    return rows.map((r) => this.mapBoard(r));
  }

  public createBoard(input: { name: string; color: string; icon: BoardIconName }): Board {
    const name = input.name.trim();
    if (!name) throw new Error('Board name cannot be empty');

    const maxOrder = (
      this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM boards').get() as { m: number }
    ).m;
    const now = Date.now();
    const res = this.db
      .prepare('INSERT INTO boards (name, color, icon, sort_order, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name, input.color || '#6366f1', input.icon || 'folder', maxOrder + 1, now);

    const row = this.db
      .prepare(
        `SELECT b.*, 0 as clip_count FROM boards b WHERE b.id = ?`
      )
      .get(Number(res.lastInsertRowid)) as unknown as BoardRow;
    return this.mapBoard(row);
  }

  public updateBoard(
    id: number,
    input: { name?: string; color?: string; icon?: BoardIconName }
  ): Board | null {
    const existing = this.db.prepare('SELECT * FROM boards WHERE id = ?').get(id) as
      | BoardRow
      | undefined;
    if (!existing) return null;

    const name = input.name !== undefined ? input.name.trim() || existing.name : existing.name;
    const color = input.color ?? existing.color;
    const icon = input.icon ?? existing.icon;

    this.db
      .prepare('UPDATE boards SET name = ?, color = ?, icon = ? WHERE id = ?')
      .run(name, color, icon, id);

    const updated = this.db
      .prepare(
        `SELECT b.*, COUNT(c.id) as clip_count
         FROM boards b
         LEFT JOIN clips c ON c.board_id = b.id
         WHERE b.id = ?
         GROUP BY b.id`
      )
      .get(id) as unknown as BoardRow;
    return this.mapBoard(updated);
  }

  public deleteBoard(id: number): boolean {
    const res = this.db.prepare('DELETE FROM boards WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // --- Settings ---

  public getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as unknown as Array<{
      key: string;
      value: string;
    }>;
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
      maxHistory: Number(map.get('maxHistory') ?? DEFAULT_SETTINGS.maxHistory),
      capturePaused:
        map.has('capturePaused') ? map.get('capturePaused') === 'true' : DEFAULT_SETTINGS.capturePaused,
      autoHideOnCopy:
        map.has('autoHideOnCopy')
          ? map.get('autoHideOnCopy') === 'true'
          : DEFAULT_SETTINGS.autoHideOnCopy,
      blurHide: map.has('blurHide') ? map.get('blurHide') === 'true' : DEFAULT_SETTINGS.blurHide,
    };
  }

  public updateSettings(partial: Partial<AppSettings>): AppSettings {
    const upsert = this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    if (partial.maxHistory !== undefined) {
      const clamped = Math.min(5000, Math.max(50, Math.round(partial.maxHistory)));
      upsert.run('maxHistory', String(clamped));
    }
    if (partial.capturePaused !== undefined) {
      upsert.run('capturePaused', String(Boolean(partial.capturePaused)));
    }
    if (partial.autoHideOnCopy !== undefined) {
      upsert.run('autoHideOnCopy', String(Boolean(partial.autoHideOnCopy)));
    }
    if (partial.blurHide !== undefined) {
      upsert.run('blurHide', String(Boolean(partial.blurHide)));
    }
    if (partial.maxHistory !== undefined) {
      this.pruneHistory();
    }
    return this.getSettings();
  }

  public close(): void {
    this.db.close();
  }
}
