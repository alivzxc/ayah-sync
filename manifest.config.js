import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };

// Test builds can point at a stand-in server (server/cloud_local.py).
const CLOUD = process.env.VITE_CLOUD_URL || 'https://alivzxc--ayah-sync-api.us-east.modal.run';

// Chrome Web Store build (scripts/build-store.mjs): asks for as little as possible.
const STORE = !!process.env.VITE_STORE;
const SITES = STORE ? ['https://*.youtube.com/*'] : ['<all_urls>'];

export default defineManifest({
  manifest_version: 3,
  name: 'Ayah Sync',
  version: pkg.version,
  minimum_chrome_version: '116',
  description:
    'Follows Quran recitation videos word by word, with the translation underneath.',
  icons: {
    16: 'icons/icon16.png',
    48: 'icons/icon48.png',
    128: 'icons/icon128.png',
  },
  action: {
    default_popup: 'src/popup/popup.html',
    default_title: 'Ayah Sync',
  },
  background: {
    service_worker: 'src/background/service-worker.js',
    type: 'module',
  },
  permissions: [...(STORE ? [] : ['tabCapture']), 'activeTab', 'offscreen', 'storage', 'scripting'],
  // The hosted sync server (cloud/app.py).
  host_permissions: [`${CLOUD}/*`],
  // The offscreen document streams captured audio to the local recognition
  // server over a WebSocket; allow only that connection.
  content_security_policy: {
    extension_pages:
      `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self' ${STORE ? '' : 'ws://127.0.0.1:8790 ws://localhost:8790 '}${CLOUD}`,
  },
  content_scripts: [
    {
      matches: SITES,
      js: ['src/content/content.js'],
      run_at: 'document_idle',
    },
    {
      // Opens the "keep on top" window; that API only exists in the page's world.
      matches: SITES,
      js: ['src/content/pip-bridge.js'],
      run_at: 'document_idle',
      world: 'MAIN',
    },
  ],
  web_accessible_resources: [
    {
      resources: ['assets/*', 'worklet/*', 'fonts/*'],
      matches: ['<all_urls>'],
    },
  ],
});
