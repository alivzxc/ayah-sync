import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config.js';

export default defineConfig({
  plugins: [crx({ manifest })],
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
