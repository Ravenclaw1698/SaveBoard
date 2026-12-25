import type { ColorMetadata } from './types';

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function toHexByte(n: number): string {
  return clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return [0, 0, Math.round(l * 100)];
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;

  switch (max) {
    case rn:
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
      break;
    case gn:
      h = ((bn - rn) / d + 2) / 6;
      break;
    case bn:
      h = ((rn - gn) / d + 4) / 6;
      break;
  }

  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;

  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (hn < 60) [r1, g1, b1] = [c, x, 0];
  else if (hn < 120) [r1, g1, b1] = [x, c, 0];
  else if (hn < 180) [r1, g1, b1] = [0, c, x];
  else if (hn < 240) [r1, g1, b1] = [0, x, c];
  else if (hn < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
  ];
}

function buildMetadata(r: number, g: number, b: number, a = 1): ColorMetadata {
  const rr = clamp(Math.round(r), 0, 255);
  const gg = clamp(Math.round(g), 0, 255);
  const bb = clamp(Math.round(b), 0, 255);
  const aa = clamp(Number(a.toFixed(3)), 0, 1);

  const hexBase = `#${toHexByte(rr)}${toHexByte(gg)}${toHexByte(bb)}`.toUpperCase();
  const hex = aa < 1 ? `${hexBase}${toHexByte(aa * 255).toUpperCase()}` : hexBase;

  const rgb =
    aa < 1
      ? `rgba(${rr}, ${gg}, ${bb}, ${aa})`
      : `rgb(${rr}, ${gg}, ${bb})`;

  const [h, s, l] = rgbToHsl(rr, gg, bb);
  const hsl =
    aa < 1
      ? `hsla(${h}, ${s}%, ${l}%, ${aa})`
      : `hsl(${h}, ${s}%, ${l}%)`;

  // Relative luminance for contrast-aware text
  const luminance = (0.299 * rr + 0.587 * gg + 0.114 * bb) / 255;

  return {
    hex,
    rgb,
    hsl,
    cssVar: `--accent-color: ${hex};`,
    r: rr,
    g: gg,
    b: bb,
    a: aa,
    isLight: luminance > 0.62,
  };
}

function parseAlpha(raw: string | undefined): number {
  if (!raw) return 1;
  const trimmed = raw.trim();
  if (trimmed.endsWith('%')) {
    return clamp(parseFloat(trimmed.slice(0, -1)) / 100, 0, 1);
  }
  const num = parseFloat(trimmed);
  return Number.isNaN(num) ? 1 : clamp(num, 0, 1);
}

export function parseColorString(input: string): ColorMetadata | null {
  const s = input.trim();
  if (s.length < 4 || s.length > 64) return null;

  // Hex: #RGB, #RGBA, #RRGGBB, #RRGGBBAA
  const hexMatch = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(s);
  if (hexMatch) {
    const raw = hexMatch[1];
    if (raw.length === 3 || raw.length === 4) {
      const r = parseInt(raw[0] + raw[0], 16);
      const g = parseInt(raw[1] + raw[1], 16);
      const b = parseInt(raw[2] + raw[2], 16);
      const a = raw.length === 4 ? parseInt(raw[3] + raw[3], 16) / 255 : 1;
      return buildMetadata(r, g, b, a);
    }
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1;
    return buildMetadata(r, g, b, a);
  }

  // rgb() / rgba() (comma or modern space/slash syntax)
  const rgbMatch =
    /^rgba?\(\s*(\d{1,3}(?:\.\d+)?%?)\s*[,\s]\s*(\d{1,3}(?:\.\d+)?%?)\s*[,\s]\s*(\d{1,3}(?:\.\d+)?%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(
      s
    );
  if (rgbMatch) {
    const parseChannel = (val: string) =>
      val.endsWith('%') ? (parseFloat(val) / 100) * 255 : parseFloat(val);
    const r = parseChannel(rgbMatch[1]);
    const g = parseChannel(rgbMatch[2]);
    const b = parseChannel(rgbMatch[3]);
    if (r > 255 || g > 255 || b > 255) return null;
    const a = parseAlpha(rgbMatch[4]);
    return buildMetadata(r, g, b, a);
  }

  // hsl() / hsla()
  const hslMatch =
    /^hsla?\(\s*(-?\d+(?:\.\d+)?)(?:deg)?\s*[,\s]\s*(\d{1,3}(?:\.\d+)?)%\s*[,\s]\s*(\d{1,3}(?:\.\d+)?)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(
      s
    );
  if (hslMatch) {
    const h = parseFloat(hslMatch[1]);
    const sat = parseFloat(hslMatch[2]);
    const light = parseFloat(hslMatch[3]);
    if (sat > 100 || light > 100) return null;
    const [r, g, b] = hslToRgb(h, sat, light);
    const a = parseAlpha(hslMatch[4]);
    return buildMetadata(r, g, b, a);
  }

  return null;
}
