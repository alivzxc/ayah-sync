/* Release "What's new" popup (vanilla JS, no dependencies). Pair with whats-new.css.
 *
 * Rules it enforces (these ARE the feature, don't loosen them):
 *   1. Shown at most ONCE per version, ever. The version is recorded the moment it is shown (or skipped), so closing without pressing the button still counts.
 *   2. Never on a fresh install (the onboarding covers that): only when the user is UPGRADING, i.e. a previous version was recorded OR existing user data is present.
 *   3. Only for versions that have notes. A release without an entry in `notes` is silent (the version is still recorded).
 *   4. Not shown out of the blue: it waits until the user opens the product's main UI (call show() then); a small NEW dot (.wn-badge.has-new) hints until then.
 *   5. Esc, the button, and a click outside all close it.
 *
 *   const wn = await WhatsNew.init({
 *     version: '0.17.1',                                 // chrome.runtime.getManifest().version, package.json version, ...
 *     notes: { '0.17.1': { title: 'Glass preview cards', items: [['Hover to preview', 'Rest your pointer on any sound...'], ['Export', '...']] } },
 *     storage: chrome.storage.local,                     // anything with async get(keys) -> object and set(obj). Plain localStorage: see asyncLocalStorage() below
 *     key: 'seen_ver',                                   // storage key that remembers the last version the user was told about
 *     userDataKeys: ['playlists', 'settings'],           // if ANY of these exist the user is not new (covers upgrades from builds that predate this popup)
 *     host: panelEl,                                     // position:relative element the overlay covers (e.g. your panel/app root)
 *     badge: launcherEl,                                 // OPTIONAL element that gets .wn-badge + .has-new while a popup is pending
 *     button: 'Got it'                                   // OPTIONAL label (rendered uppercase mono)
 *   });
 *   openMainUi(); wn.show();                             // call show() when the user first opens the main UI after the update; no-op if nothing is pending
 *   wn.pending  // the notes object if one is waiting, else null
 */
(function (root) {
  'use strict';
  const el = (t, c) => { const e = document.createElement(t); if (c) e.className = c; return e; };

  // handy adapter if you only have localStorage (values are JSON)
  function asyncLocalStorage(prefix = '') {
    return {
      get: async keys => Object.fromEntries([].concat(keys).map(k => [k, JSON.parse(localStorage.getItem(prefix + k) || 'null')]).filter(e => e[1] !== null)),
      set: async o => { for (const [k, v] of Object.entries(o)) localStorage.setItem(prefix + k, JSON.stringify(v)); }
    };
  }

  async function init(o) {
    const cfg = Object.assign({ key: 'seen_ver', userDataKeys: [], button: 'Got it' }, o);
    let pending = null, node = null;
    if (cfg.badge) cfg.badge.classList.add('wn-badge');
    try {
      const r = await cfg.storage.get([cfg.key, ...cfg.userDataKeys]);
      if (r[cfg.key] !== cfg.version) {
        const upgrading = !!r[cfg.key] || cfg.userDataKeys.some(k => r[k] != null); // fresh installs have neither
        await cfg.storage.set({ [cfg.key]: cfg.version });                          // recorded now: it can only ever appear once
        if (upgrading && cfg.notes[cfg.version]) { pending = cfg.notes[cfg.version]; if (cfg.badge) cfg.badge.classList.add('has-new'); }
      }
    } catch (_) { /* storage unavailable: show nothing rather than risk nagging */ }

    function close() { const n = node; if (!n) return; node = null; n.classList.remove('show'); document.removeEventListener('keydown', onKey, true); setTimeout(() => n.remove(), 380); }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
    function show() {
      if (!pending || node) return;
      const n = pending; pending = null; if (cfg.badge) cfg.badge.classList.remove('has-new');
      const w = el('div', 'wn');
      w.innerHTML = '<div class="wn-card" role="dialog" aria-label="What is new"><div class="wn-kick"></div><h3></h3><ul></ul><button class="wn-btn" type="button"></button></div>';
      w.querySelector('.wn-kick').textContent = "What's new  ·  v" + cfg.version;
      w.querySelector('h3').textContent = n.title;
      n.items.forEach(([t, d], i) => { const li = el('li'), ic = el('i'), box = el('div'), b = el('b'), sp = el('span'); ic.textContent = i + 1; b.textContent = t; sp.textContent = d; box.append(b, sp); li.append(ic, box); w.querySelector('ul').append(li); });
      const btn = w.querySelector('.wn-btn'); btn.textContent = cfg.button; btn.onclick = close;
      w.addEventListener('click', e => { if (e.target === w) close(); });
      document.addEventListener('keydown', onKey, true);
      cfg.host.append(w); node = w; void w.offsetWidth; w.classList.add('show');
    }
    return { show, close, get pending() { return pending; } };
  }
  root.WhatsNew = { init, asyncLocalStorage };
})(typeof window !== 'undefined' ? window : this);
