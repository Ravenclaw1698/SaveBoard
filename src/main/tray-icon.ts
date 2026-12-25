import fs from 'node:fs';
import path from 'node:path';
import { nativeImage, type NativeImage } from 'electron';

function inRoundedRect(
  x: number,
  y: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  radius: number
): boolean {
  if (x < rx || x >= rx + rw || y < ry || y >= ry + rh) return false;
  const cx = Math.max(rx + radius, Math.min(x, rx + rw - radius));
  const cy = Math.max(ry + radius, Math.min(y, ry + rh - radius));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

/**
 * Generates a crisp anti-aliased RGBA clipboard icon for Linux StatusNotifierItem trays and desktop windows.
 */
export function buildSaveBoardIcon(size = 64): NativeImage {
  const buf = Buffer.alloc(size * size * 4);
  const s = size / 64;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 2x2 supersampling for crisp edges
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (const oy of [0.25, 0.75]) {
        for (const ox of [0.25, 0.75]) {
          const px = (x + ox) / s;
          const py = (y + oy) / s;

          let r = 0;
          let g = 0;
          let b = 0;
          let a = 0;

          // Rounded square gradient badge (indigo -> cobalt)
          if (inRoundedRect(px, py, 4, 4, 56, 56, 15)) {
            const t = (px + py) / 128;
            r = Math.round(79 + (59 - 79) * t);
            g = Math.round(70 + (130 - 70) * t);
            b = Math.round(229 + (246 - 229) * t);
            a = 255;

            // Clipboard board outline
            const outerBoard = inRoundedRect(px, py, 16, 17, 32, 35, 5);
            const innerBoard = inRoundedRect(px, py, 20.5, 21.5, 23, 26, 2.5);
            if (outerBoard && !innerBoard) {
              r = 255;
              g = 255;
              b = 255;
            }

            // Clipboard top clip clasp
            if (inRoundedRect(px, py, 24, 12.5, 16, 7.5, 3.2)) {
              r = 255;
              g = 255;
              b = 255;
            }

            // Two horizontal text lines inside clipboard
            if (
              inRoundedRect(px, py, 24.5, 28, 15, 3.2, 1.5) ||
              inRoundedRect(px, py, 24.5, 35, 10.5, 3.2, 1.5)
            ) {
              r = 224;
              g = 231;
              b = 255;
            }
          }

          rAcc += r;
          gAcc += g;
          bAcc += b;
          aAcc += a;
        }
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(rAcc / 4);
      buf[idx + 1] = Math.round(gAcc / 4);
      buf[idx + 2] = Math.round(bAcc / 4);
      buf[idx + 3] = Math.round(aAcc / 4);
    }
  }

  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

export function ensureIconFile(dataDir: string, size = 128): string {
  const iconPath = path.join(dataDir, `saveboard-icon-${size}.png`);
  if (!fs.existsSync(iconPath)) {
    const img = buildSaveBoardIcon(size);
    fs.writeFileSync(iconPath, img.toPNG());
  }
  return iconPath;
}
