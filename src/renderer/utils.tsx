import React from 'react';
import type { Clip } from '../shared/types';

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function formatFullDateTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getClipSectionLabel(clip: Clip): string {
  if (clip.isPinned) return 'Pinned';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  if (clip.updatedAt >= startOfToday) return 'Today';
  if (clip.updatedAt >= startOfYesterday) return 'Yesterday';
  return 'Earlier';
}

export function getThumbUrl(clip: Clip): string | null {
  if (!clip.metadata.thumbFile) return null;
  return `saveboard-media://thumb/${encodeURIComponent(clip.metadata.thumbFile)}`;
}

export function getImageUrl(clip: Clip): string | null {
  if (!clip.metadata.imageFile) return null;
  return `saveboard-media://image/${encodeURIComponent(clip.metadata.imageFile)}`;
}

const CODE_TOKEN_REGEX =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|if|else|for|while|switch|case|break|import|export|from|default|class|interface|type|async|await|try|catch|throw|new|def|elif|pass|with|as|yield|lambda|SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|JOIN|ORDER|BY|GROUP|LIMIT|fn|pub|struct|enum|impl|use|match|mut|package|func|go|defer|sudo|echo|export|true|false|null|undefined|None|True|False)\b|\b\d+(?:\.\d+)?\b)/g;

export function renderHighlightedLine(line: string): React.ReactNode {
  if (!line) return ' ';
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  CODE_TOKEN_REGEX.lastIndex = 0;

  while ((match = CODE_TOKEN_REGEX.exec(line)) !== null) {
    if (match.index > lastIdx) {
      parts.push(line.slice(lastIdx, match.index));
    }
    const token = match[0];
    let cls = 'text-zinc-200';
    if (token.startsWith('//') || token.startsWith('#') || token.startsWith('/*')) {
      cls = 'text-zinc-500 italic';
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith('`')) {
      cls = 'text-emerald-300';
    } else if (/^\d/.test(token)) {
      cls = 'text-amber-300';
    } else {
      cls = 'text-indigo-300 font-medium';
    }
    parts.push(
      <span key={`${match.index}-${token.length}`} className={cls}>
        {token}
      </span>
    );
    lastIdx = match.index + token.length;
  }

  if (lastIdx < line.length) {
    parts.push(line.slice(lastIdx));
  }
  return parts;
}
