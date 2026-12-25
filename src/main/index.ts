import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net as electronNet,
  protocol,
  screen,
  shell,
  Tray,
} from 'electron';
import { SaveBoardDatabase } from './db';
import { ClipboardWatcher } from './clipboard-watcher';
import { buildSaveBoardIcon, ensureIconFile } from './tray-icon';
import type { AppSettings, BoardIconName, ClipQuery, SystemInfo } from '../shared/types';

// Must be registered before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'saveboard-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

app.setName('saveboard');

const isStartHidden =
  process.argv.includes('--hidden') || process.argv.includes('--background');
const isToggleOnly = process.argv.includes('--toggle');
const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const appRoot = path.resolve(__dirname, '..');

function getSocketPath(): string {
  const runtimeDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();
  return path.join(runtimeDir, 'saveboard.sock');
}

function getDataDir(): string {
  const xdgData = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(xdgData, 'saveboard');
}

// Fast-path toggle when invoked via `--toggle` against an already running instance
function trySendSocketCommand(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const sockPath = getSocketPath();
    if (!fs.existsSync(sockPath)) {
      resolve(false);
      return;
    }
    const client = net.createConnection({ path: sockPath }, () => {
      client.end(`${command}\n`);
      resolve(true);
    });
    client.setTimeout(350, () => {
      client.destroy();
      resolve(false);
    });
    client.on('error', () => {
      resolve(false);
    });
  });
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let db: SaveBoardDatabase | null = null;
let watcher: ClipboardWatcher | null = null;
let socketServer: net.Server | null = null;
let isQuitting = false;
let isDialogOpen = false;
let blurTimer: NodeJS.Timeout | null = null;
let lastShownAt = 0;

function positionWindowCentered(win: BrowserWindow): void {
  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const { x, y, width, height } = display.workArea;
    const [winW, winH] = win.getSize();
    const targetX = Math.round(x + (width - winW) / 2);
    // Slightly above vertical center (Raycast / Spotlight feel)
    const targetY = Math.round(y + Math.max(32, (height - winH) * 0.36));
    win.setPosition(targetX, targetY, false);
  } catch {
    win.center();
  }
}

function showPopup(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (blurTimer) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
  lastShownAt = Date.now();
  positionWindowCentered(mainWindow);
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('saveboard:window-shown');
}

function hidePopup(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  }
}

function togglePopup(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    hidePopup();
  } else {
    showPopup();
  }
}

function broadcastClipsChanged(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('saveboard:clips-changed');
  }
}

function broadcastSettingsChanged(settings: AppSettings): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('saveboard:settings-changed', settings);
  }
  refreshTrayMenu();
}

function refreshTrayMenu(): void {
  if (!tray || !db) return;
  const settings = db.getSettings();
  const menu = Menu.buildFromTemplate([
    {
      label: 'Toggle SaveBoard',
      click: () => togglePopup(),
    },
    { type: 'separator' },
    {
      label: settings.capturePaused ? 'Resume Clipboard Capture' : 'Pause Clipboard Capture',
      click: () => {
        if (!db) return;
        const updated = db.updateSettings({ capturePaused: !settings.capturePaused });
        broadcastSettingsChanged(updated);
      },
    },
    {
      label: 'Clear Unpinned History',
      click: () => {
        if (!db) return;
        db.clearHistory(true);
        broadcastClipsChanged();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit SaveBoard',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(
    settings.capturePaused ? 'SaveBoard (Capture Paused)' : 'SaveBoard — Clipboard Manager'
  );
}

function createTray(dataDir: string): void {
  try {
    const iconPath = ensureIconFile(dataDir, 64);
    tray = new Tray(iconPath);
    tray.on('click', () => togglePopup());
    refreshTrayMenu();
  } catch {
    // Tray may not be available on minimal compositors without StatusNotifierHost
    tray = null;
  }
}

function createWindow(dataDir: string): BrowserWindow {
  const icon = buildSaveBoardIcon(128);
  ensureIconFile(dataDir, 128);

  const win = new BrowserWindow({
    title: 'SaveBoard',
    width: 360,
    height: 450,
    minWidth: 320,
    minHeight: 340,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(path.join(appRoot, 'dist', 'index.html'));
  }

  win.once('ready-to-show', () => {
    if (!isStartHidden) {
      showPopup();
    }
  });

  win.on('blur', () => {
    if (isDialogOpen || isQuitting) return;
    if (!db?.getSettings().blurHide) return;
    // Ignore transient Wayland focus settle immediately after showing
    if (Date.now() - lastShownAt < 350) return;

    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      blurTimer = null;
      if (win && !win.isDestroyed() && !win.isFocused() && !isDialogOpen) {
        win.hide();
      }
    }, 140);
  });

  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  return win;
}

function startSocketServer(): void {
  const sockPath = getSocketPath();
  fs.rmSync(sockPath, { force: true });

  socketServer = net.createServer((socket) => {
    let data = '';
    socket.on('data', (chunk) => {
      data += chunk.toString('utf8');
      if (data.includes('\n')) {
        const cmd = data.trim().toLowerCase();
        if (cmd === 'toggle') togglePopup();
        else if (cmd === 'show') showPopup();
        else if (cmd === 'hide') hidePopup();
        else if (cmd === 'quit') {
          isQuitting = true;
          app.quit();
        }
        socket.end('ok\n');
      }
    });
  });

  socketServer.on('error', () => {
    // Ignore if socket cannot bind
  });

  socketServer.listen(sockPath, () => {
    try {
      fs.chmodSync(sockPath, 0o600);
    } catch {
      // Best-effort permission lock
    }
  });
}

function registerMediaProtocol(database: SaveBoardDatabase): void {
  protocol.handle('saveboard-media', (request) => {
    const url = new URL(request.url);
    const kind = url.hostname; // 'image' | 'thumb'
    const fileName = path.basename(decodeURIComponent(url.pathname));

    const baseDir = kind === 'thumb' ? database.thumbsDir : database.imagesDir;
    const fullPath = path.join(baseDir, fileName);

    if (!fs.existsSync(fullPath)) {
      return new Response('Not Found', { status: 404 });
    }
    return electronNet.fetch(pathToFileURL(fullPath).toString());
  });
}

function registerIpcHandlers(database: SaveBoardDatabase, clipWatcher: ClipboardWatcher): void {
  ipcMain.handle('clips:get', (_e, query?: ClipQuery) => database.getClips(query));
  ipcMain.handle('clips:counts', () => database.getCounts());

  ipcMain.handle('clips:copy', async (_e, id: number, overrideText?: string) => {
    const clip = database.getClipById(id);
    if (!clip) return false;
    const ok = await clipWatcher.writeClipToSystem(clip, overrideText);
    if (ok) {
      database.markCopied(id);
      broadcastClipsChanged();
      hidePopup();
    }
    return ok;
  });

  ipcMain.handle('clips:togglePin', (_e, id: number) => {
    const updated = database.togglePin(id);
    broadcastClipsChanged();
    return updated;
  });

  ipcMain.handle('clips:moveToBoard', (_e, id: number, boardId: number | null) => {
    const updated = database.moveClipToBoard(id, boardId);
    broadcastClipsChanged();
    return updated;
  });

  ipcMain.handle('clips:updateContent', (_e, id: number, content: string) => {
    const updated = database.updateClipContent(id, content);
    broadcastClipsChanged();
    return updated;
  });

  ipcMain.handle('clips:delete', (_e, id: number) => {
    const ok = database.deleteClip(id);
    if (ok) broadcastClipsChanged();
    return ok;
  });

  ipcMain.handle('clips:clear', (_e, keepPinned = true) => {
    const removed = database.clearHistory(keepPinned);
    broadcastClipsChanged();
    return removed;
  });

  ipcMain.handle('clips:saveImageAs', async (_e, id: number) => {
    const clip = database.getClipById(id);
    if (!clip || clip.type !== 'image') return null;
    const srcPath = database.getImagePath(clip);
    if (!srcPath) return null;

    const ext = path.extname(srcPath) || '.png';
    isDialogOpen = true;
    try {
      const saveOptions = {
        title: 'Save Clipboard Image',
        defaultPath: path.join(os.homedir(), 'Pictures', `saveboard-${clip.id}${ext}`),
        filters: [
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      };
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, saveOptions)
        : await dialog.showSaveDialog(saveOptions);
      if (result.canceled || !result.filePath) return null;
      fs.copyFileSync(srcPath, result.filePath);
      return result.filePath;
    } finally {
      isDialogOpen = false;
    }
  });

  ipcMain.handle('app:openExternal', async (_e, url: string) => {
    if (!/^https?:\/\//i.test(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('boards:get', () => database.getBoards());

  ipcMain.handle(
    'boards:create',
    (_e, input: { name: string; color: string; icon: BoardIconName }) => {
      const created = database.createBoard(input);
      broadcastClipsChanged();
      return created;
    }
  );

  ipcMain.handle(
    'boards:update',
    (_e, id: number, input: { name?: string; color?: string; icon?: BoardIconName }) => {
      const updated = database.updateBoard(id, input);
      broadcastClipsChanged();
      return updated;
    }
  );

  ipcMain.handle('boards:delete', (_e, id: number) => {
    const ok = database.deleteBoard(id);
    if (ok) broadcastClipsChanged();
    return ok;
  });

  ipcMain.handle('settings:get', () => database.getSettings());
  ipcMain.handle('settings:update', (_e, partial: Partial<AppSettings>) => {
    const updated = database.updateSettings(partial);
    broadcastSettingsChanged(updated);
    return updated;
  });

  ipcMain.handle('system:info', (): SystemInfo => ({
    sessionType: process.env.XDG_SESSION_TYPE || (process.env.WAYLAND_DISPLAY ? 'wayland' : 'x11'),
    desktop: process.env.XDG_CURRENT_DESKTOP || 'Linux',
    watcherMode: clipWatcher.watcherMode,
    hasWlCopy: clipWatcher.hasWlCopy,
    dataDir: database.dataDir,
    socketPath: getSocketPath(),
    toggleScriptPath: path.join(appRoot, 'scripts', 'saveboard-toggle.sh'),
    appRoot,
  }));

  ipcMain.handle('window:hide', () => hidePopup());
  ipcMain.handle('app:quit', () => {
    isQuitting = true;
    app.quit();
  });
}

async function bootstrap(): Promise<void> {
  if (isToggleOnly) {
    const handled = await trySendSocketCommand('toggle');
    if (handled) {
      app.exit(0);
      return;
    }
  }

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    await trySendSocketCommand('toggle');
    app.exit(0);
    return;
  }

  app.on('second-instance', () => {
    togglePopup();
  });

  await app.whenReady();

  const dataDir = getDataDir();
  db = new SaveBoardDatabase(dataDir);
  registerMediaProtocol(db);

  watcher = new ClipboardWatcher(db, () => broadcastClipsChanged());
  await watcher.start();

  registerIpcHandlers(db, watcher);
  mainWindow = createWindow(dataDir);
  createTray(dataDir);
  startSocketServer();

  app.on('before-quit', () => {
    isQuitting = true;
    watcher?.stop();
    socketServer?.close();
    fs.rmSync(getSocketPath(), { force: true });
    db?.close();
  });
}

void bootstrap();
