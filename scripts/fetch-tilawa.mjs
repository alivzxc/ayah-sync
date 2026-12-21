// Copies the on-device recogniser into public/ so it ships inside the
// extension (Chrome extensions must not load code from the internet):
//   public/tilawa/lite.onnx    Tilawa v3 lite model (25 MB, MIT), downloaded once
//                              from tilawa.dev and checked against its sha256
//   public/tilawa/ref-v3.json  Tilawa's Quran reference
//   public/ort/                ONNX Runtime WebAssembly files (MIT)
// Run: npm run fetch-tilawa
import { createTilawa } from '@tilawa/core/node';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const nm = join(root, 'node_modules');
const out = (...p) => join(root, 'public', ...p);
mkdirSync(out('tilawa'), { recursive: true });
mkdirSync(out('ort'), { recursive: true });

const t = await createTilawa({ tier: 'lite', telemetry: false, wordVerifier: false }); // downloads + verifies
const { id, version, sha256 } = t.model;
await t.dispose();
const model = join(homedir(), '.cache', 'tilawa', `${id}@${version}`, 'model.onnx');
const got = createHash('sha256').update(readFileSync(model)).digest('hex');
if (got !== sha256) throw new Error(`model checksum mismatch: ${got}`);
copyFileSync(model, out('tilawa', 'lite.onnx'));
for (const f of ['ref-v3.json']) copyFileSync(join(nm, '@tilawa/core/assets', f), out('tilawa', f));
copyFileSync(join(nm, '@tilawa/core/LICENSE'), out('tilawa', 'LICENSE.txt'));
copyFileSync(join(nm, '@tilawa/core/NOTICE.md'), out('tilawa', 'NOTICE.md'));
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) {
  copyFileSync(join(nm, 'onnxruntime-web/dist', f), out('ort', f));
}
console.log(`ok: ${id}@${version} (${sha256.slice(0, 12)}…)`);
