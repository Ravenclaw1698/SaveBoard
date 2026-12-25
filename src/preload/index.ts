import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  BoardIconName,
  ClipQuery,
  SaveBoardApi,
} from '../shared/types';

const api: SaveBoardApi = {
  getClips: (query?: ClipQuery) => ipcRenderer.invoke('clips:get', query),
  getCounts: () => ipcRenderer.invoke('clips:counts'),
  copyClip: (id: number, overrideText?: string) =>
    ipcRenderer.invoke('clips:copy', id, overrideText),
  togglePin: (id: number) => ipcRenderer.invoke('clips:togglePin', id),
  moveClipToBoard: (id: number, boardId: number | null) =>
    ipcRenderer.invoke('clips:moveToBoard', id, boardId),
  updateClipContent: (id: number, content: string) =>
    ipcRenderer.invoke('clips:updateContent', id, content),
  deleteClip: (id: number) => ipcRenderer.invoke('clips:delete', id),
  clearHistory: (keepPinned?: boolean) => ipcRenderer.invoke('clips:clear', keepPinned),
  saveImageAs: (id: number) => ipcRenderer.invoke('clips:saveImageAs', id),
  openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url),

  getBoards: () => ipcRenderer.invoke('boards:get'),
  createBoard: (input: { name: string; color: string; icon: BoardIconName }) =>
    ipcRenderer.invoke('boards:create', input),
  updateBoard: (
    id: number,
    input: { name?: string; color?: string; icon?: BoardIconName }
  ) => ipcRenderer.invoke('boards:update', id, input),
  deleteBoard: (id: number) => ipcRenderer.invoke('boards:delete', id),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (partial: Partial<AppSettings>) =>
    ipcRenderer.invoke('settings:update', partial),
  getSystemInfo: () => ipcRenderer.invoke('system:info'),

  hideWindow: () => ipcRenderer.invoke('window:hide'),
  quitApp: () => ipcRenderer.invoke('app:quit'),

  onClipsChanged: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('saveboard:clips-changed', handler);
    return () => ipcRenderer.removeListener('saveboard:clips-changed', handler);
  },

  onWindowShown: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('saveboard:window-shown', handler);
    return () => ipcRenderer.removeListener('saveboard:window-shown', handler);
  },

  onSettingsChanged: (cb: (settings: AppSettings) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, settings: AppSettings) => cb(settings);
    ipcRenderer.on('saveboard:settings-changed', handler);
    return () => ipcRenderer.removeListener('saveboard:settings-changed', handler);
  },
};

contextBridge.exposeInMainWorld('saveboard', api);
