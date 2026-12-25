export type ClipType = 'text' | 'link' | 'color' | 'code' | 'image';

export type BoardIconName =
  | 'folder'
  | 'code'
  | 'palette'
  | 'link'
  | 'briefcase'
  | 'bookmark'
  | 'terminal'
  | 'sparkles'
  | 'flame'
  | 'star';

export interface ColorMetadata {
  hex: string;
  rgb: string;
  hsl: string;
  cssVar: string;
  r: number;
  g: number;
  b: number;
  a: number;
  isLight: boolean;
}

export interface ClipMetadata {
  charCount?: number;
  wordCount?: number;
  lineCount?: number;
  domain?: string;
  urlProtocol?: string;
  urlPath?: string;
  language?: string;
  color?: ColorMetadata;
  width?: number;
  height?: number;
  fileSize?: number;
  mimeType?: string;
  imageFile?: string;
  thumbFile?: string;
  sourceApp?: string;
}

export interface Clip {
  id: number;
  hash: string;
  type: ClipType;
  content: string;
  preview: string;
  metadata: ClipMetadata;
  isPinned: boolean;
  boardId: number | null;
  copyCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface Board {
  id: number;
  name: string;
  color: string;
  icon: BoardIconName;
  sortOrder: number;
  clipCount: number;
  createdAt: number;
}

export interface ClipQuery {
  search?: string;
  type?: ClipType | 'all';
  boardId?: number | 'pinned' | 'all';
  limit?: number;
}

export interface ClipCounts {
  all: number;
  pinned: number;
  byType: Record<ClipType, number>;
}

export interface AppSettings {
  maxHistory: number;
  capturePaused: boolean;
  autoHideOnCopy: boolean;
  blurHide: boolean;
}

export interface SystemInfo {
  sessionType: string;
  desktop: string;
  watcherMode: 'wl-paste' | 'electron-poll';
  hasWlCopy: boolean;
  dataDir: string;
  socketPath: string;
  toggleScriptPath: string;
  appRoot: string;
}

export interface SaveBoardApi {
  getClips(query?: ClipQuery): Promise<Clip[]>;
  getCounts(): Promise<ClipCounts>;
  copyClip(id: number, overrideText?: string): Promise<boolean>;
  togglePin(id: number): Promise<Clip | null>;
  moveClipToBoard(id: number, boardId: number | null): Promise<Clip | null>;
  updateClipContent(id: number, content: string): Promise<Clip | null>;
  deleteClip(id: number): Promise<boolean>;
  clearHistory(keepPinned?: boolean): Promise<number>;
  saveImageAs(id: number): Promise<string | null>;
  openExternal(url: string): Promise<boolean>;
  getBoards(): Promise<Board[]>;
  createBoard(input: { name: string; color: string; icon: BoardIconName }): Promise<Board>;
  updateBoard(
    id: number,
    input: { name?: string; color?: string; icon?: BoardIconName }
  ): Promise<Board | null>;
  deleteBoard(id: number): Promise<boolean>;
  getSettings(): Promise<AppSettings>;
  updateSettings(partial: Partial<AppSettings>): Promise<AppSettings>;
  getSystemInfo(): Promise<SystemInfo>;
  hideWindow(): Promise<void>;
  quitApp(): Promise<void>;
  onClipsChanged(cb: () => void): () => void;
  onWindowShown(cb: () => void): () => void;
  onSettingsChanged(cb: (settings: AppSettings) => void): () => void;
}

declare global {
  interface Window {
    saveboard: SaveBoardApi;
  }
}
