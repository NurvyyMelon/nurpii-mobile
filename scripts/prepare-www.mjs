import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');

const ROOT_FILES = [
  'index.html',
  'styles.css',
  'sw.js',
  'manifest.webmanifest'
];

const SRC_FILES = [
  'contracts.js',
  'storage.js',
  'tools.js',
  'direct-ai.js',
  'native-bridge.js',
  'voice.js',
  'brain.js',
  'orb.js',
  'app.js'
];

const ICON_FILES = [
  'nurpii-icon.svg',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png'
];

async function main() {
  await fs.rm(wwwDir, { recursive: true, force: true });
  await fs.mkdir(path.join(wwwDir, 'src'), { recursive: true });
  await fs.mkdir(path.join(wwwDir, 'icons'), { recursive: true });

  for (const f of ROOT_FILES) {
    await fs.copyFile(path.join(rootDir, f), path.join(wwwDir, f));
  }
  for (const f of SRC_FILES) {
    await fs.copyFile(path.join(rootDir, 'src', f), path.join(wwwDir, 'src', f));
  }
  for (const f of ICON_FILES) {
    await fs.copyFile(path.join(rootDir, 'icons', f), path.join(wwwDir, 'icons', f));
  }

  console.log('Prepared www/ with all Nurpii Mobile standalone assets.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
