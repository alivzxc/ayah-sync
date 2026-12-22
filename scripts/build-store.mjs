/**
 * Builds the Chrome Web Store version into dist-store/ and zips it.
 * It differs from the GitHub build: runs by itself on YouTube only, asks for no
 * tab capture, and never uses the local helper or sends audio anywhere.
 */
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

process.env.VITE_STORE = '1';
execSync('npx vite build --outDir dist-store --emptyOutDir', { stdio: 'inherit' });

const m = JSON.parse(readFileSync('dist-store/manifest.json', 'utf-8'));
const bad = [];
if (JSON.stringify(m).includes('8790')) bad.push('local helper address in manifest');
if (m.permissions.includes('tabCapture')) bad.push('tabCapture permission');
if (m.content_scripts.some((c) => c.matches.includes('<all_urls>'))) bad.push('content script on all sites');
if (m.description.length > 132) bad.push('description over 132 characters');
for (const f of readdirSync('dist-store', { recursive: true }))
  if (/token|\.env|\.map$/i.test(f)) bad.push(`unexpected file ${f}`);
if (bad.length) throw new Error('Not store-ready: ' + bad.join(', '));

const out = `release/ayah-sync-store-${m.version}.zip`;
execSync(`python -c "import shutil;shutil.make_archive(r'${out.slice(0, -4)}','zip','${join('dist-store')}')"`, { stdio: 'inherit' });
console.log('ready:', out);
