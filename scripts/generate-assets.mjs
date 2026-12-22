/**
 * Zero-dependency asset generator for Nurpii Mobile APK & PWA:
 *  - icons/icon-192.png
 *  - icons/icon-512.png
 *  - icons/icon-maskable-512.png
 *  - android-resources/ic_stat_nurpii.png (96x96 pure white monochrome status-bar icon)
 *  - android-resources/nurpii_chime.wav (16-bit PCM futuristic harmonic chime)
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/* ----------------------------- Minimal PNG Encoder ---------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy ? rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride) :
      raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/* -------------------------- Procedural Nurpii Icons --------------------------- */

function blend(dst, idx, r, g, b, a) {
  if (a <= 0) return;
  const alpha = Math.min(1, a);
  const inv = 1 - alpha;
  dst[idx] = Math.round(dst[idx] * inv + r * alpha);
  dst[idx + 1] = Math.round(dst[idx + 1] * inv + g * alpha);
  dst[idx + 2] = Math.round(dst[idx + 2] * inv + b * alpha);
  dst[idx + 3] = 255;
}

function renderAppIcon(size, { maskable = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const scale = maskable ? 0.78 : 0.94;
  const maxR = (size / 2) * scale;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      const norm = dist / maxR;
      const angle = Math.atan2(dy, dx); // -PI..PI

      // Obsidian radial studio backdrop
      const bgT = Math.min(1, Math.hypot(dx, dy + size * 0.05) / (size * 0.65));
      buf[idx] = Math.round(17 * (1 - bgT) + 7 * bgT);
      buf[idx + 1] = Math.round(34 * (1 - bgT) + 11 * bgT);
      buf[idx + 2] = Math.round(52 * (1 - bgT) + 17 * bgT);
      buf[idx + 3] = 255;

      // Ambient cyan halo
      if (norm < 1.05) {
        const glow = Math.exp(-norm * norm * 3.1) * 0.42;
        blend(buf, idx, 34, 211, 238, glow);
      }

      // Outer dashed telemetry ring (r ~ 0.78)
      const dOuter = Math.abs(norm - 0.78);
      if (dOuter < 0.022) {
        const dash = Math.sin(angle * 18) > -0.15 ? 1 : 0;
        const aa = Math.max(0, 1 - dOuter / 0.022);
        blend(buf, idx, 34, 211, 238, aa * dash * 0.45);
      }

      // Solid primary cyan ring (r ~ 0.60)
      const dMid = Math.abs(norm - 0.60);
      if (dMid < 0.028) {
        const aa = Math.max(0, 1 - dMid / 0.028);
        blend(buf, idx, 34, 211, 238, aa * 0.72);
      }

      // Amber segmented arc (r ~ 0.44)
      const dAmber = Math.abs(norm - 0.44);
      if (dAmber < 0.022) {
        const seg = Math.sin(angle * 3 + 0.8) > -0.25 ? 1 : 0;
        const aa = Math.max(0, 1 - dAmber / 0.022);
        blend(buf, idx, 245, 158, 11, aa * seg * 0.82);
      }

      // Luminous plasma core (r <= 0.30)
      if (norm < 0.32) {
        const coreT = Math.max(0, 1 - norm / 0.32);
        blend(buf, idx, 34, 211, 238, Math.pow(coreT, 0.7) * 0.95);
      }
      if (norm < 0.14) {
        const hotT = Math.max(0, 1 - norm / 0.14);
        blend(buf, idx, 236, 254, 255, Math.pow(hotT, 0.65));
      }
    }
  }
  return encodePngRgba(size, size, buf);
}

function renderStatusBarIcon(size = 96) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const maxR = size * 0.44;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x - cx;
      const dy = y - cy;
      const norm = Math.hypot(dx, dy) / maxR;
      const angle = Math.atan2(dy, dx);

      let alpha = 0;
      // Outer segmented HUD ring
      const dOuter = Math.abs(norm - 0.90);
      if (dOuter < 0.095 && Math.sin(angle * 4 + 0.4) > -0.35) {
        alpha = Math.max(alpha, 1 - dOuter / 0.095);
      }
      // Inner solid ring
      const dInner = Math.abs(norm - 0.56);
      if (dInner < 0.085) {
        alpha = Math.max(alpha, 1 - dInner / 0.085);
      }
      // Solid center nucleus
      if (norm < 0.28) {
        alpha = Math.max(alpha, Math.min(1, (0.28 - norm) / 0.08));
      }

      buf[idx] = 255;
      buf[idx + 1] = 255;
      buf[idx + 2] = 255;
      buf[idx + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }
  return encodePngRgba(size, size, buf);
}

/* --------------------- Futuristic Harmonic Chime WAV -------------------------- */

function generateNurpiiChimeWav() {
  const sampleRate = 44100;
  const totalSec = 0.85;
  const numSamples = Math.floor(sampleRate * totalSec);
  const floatBuf = new Float32Array(numSamples);

  // Crisp futuristic 3-note HUD triad: A5 -> C#6 -> E6
  const notes = [
    { start: 0.02, dur: 0.24, freq: 880.0, amp: 0.48 },
    { start: 0.13, dur: 0.28, freq: 1108.73, amp: 0.52 },
    { start: 0.25, dur: 0.48, freq: 1318.51, amp: 0.56 }
  ];

  for (const n of notes) {
    const startIdx = Math.floor(n.start * sampleRate);
    const endIdx = Math.min(numSamples, Math.floor((n.start + n.dur) * sampleRate));
    for (let i = startIdx; i < endIdx; i++) {
      const local = (i - startIdx) / sampleRate;
      const env = Math.min(1, local / 0.014) * Math.exp(-local * 5.8);
      const sig =
        Math.sin(2 * Math.PI * n.freq * local) * 0.72 +
        Math.sin(2 * Math.PI * n.freq * 2 * local) * 0.20 +
        Math.sin(2 * Math.PI * n.freq * 3 * local) * 0.08;
      floatBuf[i] += sig * env * n.amp;
    }
  }

  const dataSize = numSamples * 2;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-0.98, Math.min(0.98, floatBuf[i]));
    wav.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return wav;
}

async function main() {
  const iconsDir = path.join(ROOT, 'icons');
  const resDir = path.join(ROOT, 'android-resources');
  await mkdir(iconsDir, { recursive: true });
  await mkdir(resDir, { recursive: true });

  const icon192 = renderAppIcon(192, { maskable: false });
  const icon512 = renderAppIcon(512, { maskable: false });
  const mask512 = renderAppIcon(512, { maskable: true });
  const statIcon = renderStatusBarIcon(96);
  const chimeWav = generateNurpiiChimeWav();

  await Promise.all([
    writeFile(path.join(iconsDir, 'icon-192.png'), icon192),
    writeFile(path.join(iconsDir, 'icon-512.png'), icon512),
    writeFile(path.join(iconsDir, 'icon-maskable-512.png'), mask512),
    writeFile(path.join(resDir, 'ic_stat_nurpii.png'), statIcon),
    writeFile(path.join(resDir, 'nurpii_chime.wav'), chimeWav)
  ]);

  console.log('Generated Nurpii Mobile native assets:', {
    'icon-192.png': icon192.length,
    'icon-512.png': icon512.length,
    'icon-maskable-512.png': mask512.length,
    'ic_stat_nurpii.png': statIcon.length,
    'nurpii_chime.wav': chimeWav.length
  });
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
