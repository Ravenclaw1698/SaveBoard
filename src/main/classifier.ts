import { parseColorString } from '../shared/color';
import type { ClipMetadata, ClipType } from '../shared/types';

export interface ClassificationResult {
  type: ClipType;
  preview: string;
  metadata: ClipMetadata;
}

function makePreview(content: string): string {
  const singleLine = content.replace(/\r?\n+/g, ' ↵ ').replace(/\s+/g, ' ').trim();
  return singleLine.length > 180 ? `${singleLine.slice(0, 179)}…` : singleLine;
}

function detectCodeLanguage(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length < 6) return null;

  // JSON object or array
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'object' && parsed !== null) {
        return 'json';
      }
    } catch {
      // Not strict JSON; continue heuristic detection
    }
  }

  // HTML / XML / SVG
  if (/^<!doctype\s+html/i.test(trimmed) || /^<(?:div|span|html|svg|section|main|header|script|style|form|button|a|p|ul|li|table|template|xml)\b[^>]*>/i.test(trimmed)) {
    return 'html';
  }

  // Shell / CLI commands
  if (
    /^#!\/(?:usr\/bin\/env\s+)?(?:ba)?sh\b/.test(trimmed) ||
    /^(?:sudo\s+)?(?:dnf|rpm|flatpak|systemctl|journalctl|hyprctl|wl-copy|wl-paste|git|docker|podman|npm|pnpm|yarn|cargo|python3?|pip|curl|wget|ssh|chmod|chown|mkdir|rm|cp|mv|ls|grep|rg|sed|awk|tar|unzip|cat|export)\s+\S+/.test(
      trimmed
    )
  ) {
    return 'bash';
  }

  // SQL
  if (
    /^(?:SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+(?:TABLE|INDEX|VIEW)|ALTER\s+TABLE|WITH\s+\w+\s+AS)\b/i.test(
      trimmed
    )
  ) {
    return 'sql';
  }

  // Python
  if (
    /^(?:from\s+[\w.]+\s+import\s+|import\s+[\w.]+|def\s+\w+\s*\(|class\s+\w+(?:\([^)]*\))?:|async\s+def\s+\w+)/m.test(
      trimmed
    )
  ) {
    return 'python';
  }

  // TypeScript / JavaScript
  if (
    /\b(?:export\s+(?:default\s+)?(?:function|const|class|interface|type)|import\s+(?:type\s+)?[\w{*\s,]+\s+from\s+['"]|const\s+\w+\s*(?::\s*[\w<>[\]| ]+)?\s*=\s*(?:async\s*)?\(|function\s+\w+\s*\(|=>\s*\{)/m.test(
      trimmed
    )
  ) {
    if (/\b(?:interface|type\s+\w+\s*=|:\s*(?:string|number|boolean|Promise<|Record<))/.test(trimmed)) {
      return 'typescript';
    }
    return 'javascript';
  }

  // Rust
  if (/^(?:pub\s+)?(?:fn\s+\w+|struct\s+\w+|enum\s+\w+|impl\b|use\s+[\w:]+;)/m.test(trimmed)) {
    return 'rust';
  }

  // Go
  if (/^(?:package\s+\w+|func\s+(?:\([^)]+\)\s*)?\w+\s*\()/m.test(trimmed)) {
    return 'go';
  }

  // CSS / SCSS
  if (
    /(?:^|\n)\s*[.#@]?[\w-]+\s*\{[^}]*:\s*[^;]+;[^}]*\}/m.test(trimmed) &&
    !trimmed.includes('function ')
  ) {
    return 'css';
  }

  // Generic code density heuristic for multi-line snippets
  const lines = trimmed.split(/\r?\n/);
  if (lines.length >= 2) {
    const codeTokens = trimmed.match(/[{};()=>[\]]/g)?.length ?? 0;
    const indentedLines = lines.filter((l) => /^(?: {2,}|\t+)\S/.test(l)).length;
    if (codeTokens >= 4 && (indentedLines >= 1 || /;\s*$/m.test(trimmed))) {
      return 'code';
    }
  }

  return null;
}

export function classifyTextClip(rawContent: string, sourceApp?: string): ClassificationResult {
  const trimmed = rawContent.trim();
  const lines = rawContent.split(/\r?\n/);
  const words = trimmed ? trimmed.split(/\s+/).length : 0;

  const baseMeta: ClipMetadata = {
    charCount: rawContent.length,
    wordCount: words,
    lineCount: lines.length,
    ...(sourceApp ? { sourceApp } : {}),
  };

  // 1. Color detection
  const color = parseColorString(trimmed);
  if (color) {
    return {
      type: 'color',
      preview: color.hex,
      metadata: {
        ...baseMeta,
        color,
      },
    };
  }

  // 2. Single URL detection
  if (!/\s/.test(trimmed) && /^https?:\/\/\S+$/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname && parsed.hostname.includes('.')) {
        return {
          type: 'link',
          preview: `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}`,
          metadata: {
            ...baseMeta,
            domain: parsed.hostname.replace(/^www\./, ''),
            urlProtocol: parsed.protocol.replace(':', ''),
            urlPath: `${parsed.pathname}${parsed.search}${parsed.hash}`,
          },
        };
      }
    } catch {
      // Not a valid URL
    }
  }

  // 3. Code detection
  const language = detectCodeLanguage(rawContent);
  if (language) {
    return {
      type: 'code',
      preview: makePreview(rawContent),
      metadata: {
        ...baseMeta,
        language,
      },
    };
  }

  // 4. Plain text
  return {
    type: 'text',
    preview: makePreview(rawContent),
    metadata: baseMeta,
  };
}
