import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config.js';
import how from './src/lib/how.json' with { type: 'json' };

export default defineConfig({
  plugins: [crx({ manifest })],
  // "How it works", shown in the card and the popup. Inlined, because a shared
  // chunk would stop the content script being a single file.
  define: { __HOW__: JSON.stringify(how) },
  // Tilawa imports the all-backends ONNX runtime; the CPU (WebAssembly) one is
  // all it needs here and half the size.
  resolve: { alias: { 'onnxruntime-web/all': 'onnxruntime-web/wasm' } },
  build: {
    rollupOptions: {
      input: {
        offscreen: 'src/offscreen/offscreen.html',
      },
    },
  },
  server: {
    port: 5190,
    strictPort: true,
  },
});
