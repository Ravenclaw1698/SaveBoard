import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { clipboard, nativeImage } from 'electron';
import type { SaveBoardDatabase } from './db';
import type { Clip } from '../shared/types';

const execFileAsync = promisify(execFile);

const IMAGE_MIME_PRIORITY = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];
const SENSITIVE_HINTS = [
  'x-kde-passwordmanagerhint',
  'application/x-keepass',
  'application/x-bitwarden',
];

async function commandExists(cmd: string): Promise<boolean> {
  try {
    await execFileAsync('which', [cmd], { timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}

async function execBuffer(
  cmd: string,
  args: string[],
  maxBuffer = 25 * 1024 * 1024
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { encoding: 'buffer', maxBuffer, timeout: 4000 },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
      }
    );
  });
}

async function detectActiveAppName(): Promise<string | undefined> {
  // Fast native active window inspection on Hyprland
  if (process.env.HYPRLAND_INSTANCE_SIGNATURE) {
    try {
      const { stdout } = await execFileAsync('hyprctl', ['activewindow', '-j'], {
        timeout: 400,
      });
      const parsed = JSON.parse(stdout) as { class?: string; initialClass?: string };
      const appClass = (parsed.class || parsed.initialClass || '').trim();
      if (appClass && appClass.toLowerCase() !== 'saveboard') {
        return appClass.replace(/^org\.[^.]+\./, '');
      }
    } catch {
      // Ignore if hyprctl fails
    }
  }
  return undefined;
}

export class ClipboardWatcher {
  private db: SaveBoardDatabase;
  private onClipAdded: () => void;
  private watchers: ChildProcess[] = [];
  private pollTimer: NodeJS.Timeout | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private pendingKind: 'TEXT' | 'IMAGE' = 'TEXT';

  private lastPollTextHash = '';
  private lastPollImageHash = '';
  private suppressHash: string | null = null;
  private suppressUntil = 0;
  private isReading = false;
  private stopped = false;

  public watcherMode: 'wl-paste' | 'electron-poll' = 'electron-poll';
  public hasWlCopy = false;

  constructor(db: SaveBoardDatabase, onClipAdded: () => void) {
    this.db = db;
    this.onClipAdded = onClipAdded;
  }

  public async start(): Promise<void> {
    this.stopped = false;
    const isWayland =
      Boolean(process.env.WAYLAND_DISPLAY) || process.env.XDG_SESSION_TYPE === 'wayland';
    const hasWlPaste = isWayland && (await commandExists('wl-paste'));
    this.hasWlCopy = isWayland && (await commandExists('wl-copy'));

    if (hasWlPaste) {
      const startedWl = await this.startWaylandWatchers();
      if (startedWl) {
        this.watcherMode = 'wl-paste';
        // Capture current clipboard snapshot on startup (non-blocking)
        void this.readWaylandClipboard('TEXT');
        return;
      }
    }

    this.watcherMode = 'electron-poll';
    this.startElectronPolling();
  }

  public stop(): void {
    this.stopped = true;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const proc of this.watchers) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Already exited
      }
    }
    this.watchers = [];
  }

  private async startWaylandWatchers(): Promise<boolean> {
    // Retry briefly at login/boot while compositor Wayland socket initializes
    let protocolReady = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await execFileAsync('wl-paste', ['--list-types'], { timeout: 1500 });
        protocolReady = true;
        break;
      } catch (err: unknown) {
        const stderr = String((err as { stderr?: string })?.stderr ?? '').toLowerCase();
        // "Nothing is copied" still means the data-control protocol IS supported!
        if (stderr.includes('nothing is copied') || stderr.includes('no selection')) {
          protocolReady = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    if (!protocolReady) return false;

    const spawnWatcher = (kind: 'TEXT' | 'IMAGE', typeArg: 'text' | 'image') => {
      const proc = spawn(
        'wl-paste',
        [
          '--type',
          typeArg,
          '--watch',
          'sh',
          '-c',
          `cat >/dev/null; printf "${kind}:%s\\n" "\${CLIPBOARD_STATE:-data}"`,
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );

      let lineBuf = '';
      proc.stdout?.on('data', (chunk: Buffer) => {
        lineBuf += chunk.toString('utf8');
        const lines = lineBuf.split('\n');
        lineBuf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          const [evtKind, state] = line.split(':');
          if (state === 'sensitive' || state === 'nil' || state === 'clear') {
            continue;
          }
          this.scheduleWaylandRead(evtKind === 'IMAGE' ? 'IMAGE' : 'TEXT');
        }
      });

      proc.on('exit', () => {
        if (!this.stopped && this.watcherMode === 'wl-paste') {
          // If compositor doesn't support wlr-data-control, gracefully fall back to polling
          const stillAlive = this.watchers.some((w) => w.exitCode === null && !w.killed);
          if (!stillAlive) {
            this.watcherMode = 'electron-poll';
            this.startElectronPolling();
          }
        }
      });

      this.watchers.push(proc);
    };

    spawnWatcher('TEXT', 'text');
    spawnWatcher('IMAGE', 'image');
    return true;
  }

  private scheduleWaylandRead(kind: 'TEXT' | 'IMAGE'): void {
    if (kind === 'IMAGE') {
      this.pendingKind = 'IMAGE';
    } else if (!this.debounceTimer) {
      this.pendingKind = 'TEXT';
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      const runKind = this.pendingKind;
      this.pendingKind = 'TEXT';
      void this.readWaylandClipboard(runKind);
    }, 65);
  }

  private isSuppressed(hash: string): boolean {
    return this.suppressHash === hash && Date.now() < this.suppressUntil;
  }

  private async readWaylandClipboard(triggerKind: 'TEXT' | 'IMAGE'): Promise<void> {
    if (this.stopped || this.isReading) return;
    if (this.db.getSettings().capturePaused) return;

    this.isReading = true;
    try {
      let types: string[] = [];
      try {
        const { stdout } = await execFileAsync('wl-paste', ['--list-types'], { timeout: 1200 });
        types = stdout
          .split(/\r?\n/)
          .map((t) => t.trim())
          .filter(Boolean);
      } catch {
        return;
      }

      if (types.length === 0) return;

      const lowerTypes = types.map((t) => t.toLowerCase());
      if (lowerTypes.some((t) => SENSITIVE_HINTS.some((hint) => t.includes(hint)))) {
        return;
      }

      const matchedImageMime = IMAGE_MIME_PRIORITY.find((mime) => lowerTypes.includes(mime));
      const hasPlainText = lowerTypes.some(
        (t) => t === 'text/plain;charset=utf-8' || t === 'text/plain' || t === 'utf8_string'
      );

      const sourceApp = await detectActiveAppName();

      // Prefer image when an image MIME is offered without plain text, or when triggered by image copy
      if (matchedImageMime && (!hasPlainText || triggerKind === 'IMAGE')) {
        try {
          const imgBuf = await execBuffer('wl-paste', ['--no-newline', '--type', matchedImageMime]);
          if (imgBuf.length > 0) {
            const hash = crypto.createHash('sha256').update(imgBuf).digest('hex');
            if (!this.isSuppressed(hash)) {
              const saved = this.db.addImageClip(imgBuf, matchedImageMime, sourceApp);
              if (saved) this.onClipAdded();
            }
            return;
          }
        } catch {
          // Fall through to text if image fetch failed
        }
      }

      if (hasPlainText || lowerTypes.some((t) => t.startsWith('text/'))) {
        const textMime = lowerTypes.includes('text/plain;charset=utf-8')
          ? 'text/plain;charset=utf-8'
          : lowerTypes.includes('text/plain')
            ? 'text/plain'
            : undefined;

        const args = textMime ? ['--no-newline', '--type', textMime] : ['--no-newline'];
        try {
          const textBuf = await execBuffer('wl-paste', args);
          const text = textBuf.toString('utf8');
          if (text.trim().length > 0) {
            const hash = crypto.createHash('sha256').update(`text:${text}`).digest('hex');
            if (!this.isSuppressed(hash)) {
              const saved = this.db.addTextClip(text, sourceApp);
              if (saved) this.onClipAdded();
            }
          }
        } catch {
          // Clipboard changed mid-read or became empty
        }
      }
    } finally {
      this.isReading = false;
    }
  }

  private startElectronPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      if (this.stopped || this.db.getSettings().capturePaused) return;

      try {
        const formats = clipboard.availableFormats();
        const hasImage = formats.some((f) => f.startsWith('image/'));
        const text = clipboard.readText();

        if (hasImage && (!text || text.trim().length === 0)) {
          const img = clipboard.readImage();
          if (!img.isEmpty()) {
            const png = img.toPNG();
            const hash = crypto.createHash('sha256').update(png).digest('hex');
            if (hash !== this.lastPollImageHash && !this.isSuppressed(hash)) {
              this.lastPollImageHash = hash;
              const saved = this.db.addImageClip(png, 'image/png');
              if (saved) this.onClipAdded();
            }
            return;
          }
        }

        if (text && text.trim().length > 0) {
          const hash = crypto.createHash('sha256').update(`text:${text}`).digest('hex');
          if (hash !== this.lastPollTextHash && !this.isSuppressed(hash)) {
            this.lastPollTextHash = hash;
            const saved = this.db.addTextClip(text);
            if (saved) this.onClipAdded();
          }
        }
      } catch {
        // Ignore transient clipboard read errors
      }
    }, 550);
  }

  public async writeClipToSystem(clip: Clip, overrideText?: string): Promise<boolean> {
    if (clip.type === 'image' && !overrideText) {
      const imgPath = this.db.getImagePath(clip);
      if (!imgPath || !fs.existsSync(imgPath)) return false;

      const buffer = fs.readFileSync(imgPath);
      const hash = crypto.createHash('sha256').update(buffer).digest('hex');
      this.suppressHash = hash;
      this.suppressUntil = Date.now() + 2500;
      this.lastPollImageHash = hash;

      if (this.hasWlCopy) {
        const mime = clip.metadata.mimeType || 'image/png';
        await this.spawnWlCopy(buffer, mime);
      } else {
        clipboard.writeImage(nativeImage.createFromBuffer(buffer));
      }
      return true;
    }

    const text = overrideText ?? clip.content;
    const hash = crypto.createHash('sha256').update(`text:${text}`).digest('hex');
    this.suppressHash = hash;
    this.suppressUntil = Date.now() + 2500;
    this.lastPollTextHash = hash;

    if (this.hasWlCopy) {
      await this.spawnWlCopy(Buffer.from(text, 'utf8'), 'text/plain;charset=utf-8');
    } else {
      clipboard.writeText(text);
    }
    return true;
  }

  private spawnWlCopy(data: Buffer, mimeType: string): Promise<void> {
    return new Promise((resolve) => {
      // wl-copy forks into the background to keep serving the Wayland selection after exit
      const proc = spawn('wl-copy', ['--type', mimeType], {
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      proc.on('error', () => {
        // Fallback to Electron clipboard
        if (mimeType.startsWith('image/')) {
          clipboard.writeImage(nativeImage.createFromBuffer(data));
        } else {
          clipboard.writeText(data.toString('utf8'));
        }
        resolve();
      });
      proc.on('close', () => resolve());
      proc.stdin?.end(data);
    });
  }
}
