// AGY frame host: the themes inside a sidecar frame (Swarm and other plugin
// panes). Each is a cross-origin plugin:// iframe, so the main window's theme
// host can neither style it nor share its fonts; this script is injected into
// the frame itself and takes only what a frame needs: the theme's frame
// stylesheet (themes/frames/*.css) and the mode, seed and font the window
// tells it about.
//
// Protocol (postMessage with the parent window, which runs theme-host.js):
//   frame  -> parent  { type: 'agy-theme-query', fonts?: true }
//   parent -> frame   { type: 'agy-theme-change', theme, seed, mode }
//   parent -> frame   { type: 'agy-theme-fonts', theme, fonts: [{ family, weight, stretch, buffer }] }
// The last answer is kept in localStorage, so a frame that loads later paints
// with its theme at once instead of flashing the stock look.
function agyFrameHost(bundle) {
  const VERSION = 1;
  const existing = window.__agyFrameHost;
  if (existing?.version === VERSION) return existing.update(bundle);
  existing?.dispose();
  // Before 1.0.13 the window's full host ran in frames too, and the window
  // wrote every one of its custom properties inline on this <html>, where they
  // would outrank the frame stylesheet. Only the app's own tokens belong there.
  try { window.__agyThemeHost?.dispose?.(); } catch { /* not ours to fix */ }
  try {
    const inline = document.documentElement.style;
    for (const name of [...inline]) {
      if (/^--(sw-|o2-|md-|m-|p-|n-|agy-|nord\d)/.test(name)) inline.removeProperty(name);
    }
  } catch { /* no root yet: nothing was written */ }

  const STORE = 'agy-frame-theme';
  const read = () => {
    try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch { return null; }
  };
  const save = (state) => {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage blocked: the query answers again */ }
  };

  let current = null;            // { theme, seed, mode }
  let answered = false;
  const fontsLoaded = new Set();  // themes whose font faces are registered
  let fontsPending = false;       // asked for them, no answer yet
  const features = new Map();     // theme -> { dispose } for the theme's own script

  // A query asks for the theme's fonts too while the frame lacks them; the
  // window may not be listening yet (at startup the frame can load first), so
  // every later query asks again until they arrive
  const needsFonts = (theme) => (bundle.fonts || []).includes(theme) && !fontsLoaded.has(theme);
  const ask = () => {
    const fonts = needsFonts(current?.theme);
    if (fonts) fontsPending = true;
    try { window.parent.postMessage(fonts ? { type: 'agy-theme-query', fonts: true } : { type: 'agy-theme-query' }, '*'); } catch { /* detached */ }
  };

  function apply() {
    const root = document.documentElement;
    if (!root) return;
    const theme = current?.theme;
    const css = (theme && bundle.frames[theme]) || '';
    let style = document.getElementById('agy-theme-css');
    if (!css) {
      root.removeAttribute('data-agy-theme');
      root.removeAttribute('data-agy-seed');
      root.removeAttribute('data-agy-mode');
      style?.remove();
    } else {
      root.setAttribute('data-agy-theme', theme);
      if (current.seed) root.setAttribute('data-agy-seed', current.seed);
      else root.removeAttribute('data-agy-seed');
      root.setAttribute('data-agy-mode', current.mode === 'light' ? 'light' : 'dark');
      if (!style) {
        style = document.createElement('style');
        style.id = 'agy-theme-css';
      }
      if (style.textContent !== css) style.textContent = css;
      // Last, after the frame's own sheets: equal-specificity ties go to the
      // theme (before <head> exists it goes on <html>; moved at DOMContentLoaded)
      const parent = document.head || root;
      if (style.parentNode !== parent || style !== parent.lastElementChild) parent.appendChild(style);
      if (needsFonts(theme) && !fontsPending) ask();
    }
    for (const [name, feature] of features) {
      if (name !== theme) { feature.dispose(); features.delete(name); }
    }
    const start = theme && !features.has(theme) && FEATURES[theme];
    if (start) {
      try { features.set(theme, start()); } catch { /* the stylesheet still applies */ }
    }
    // A sidecar follows the app's theme by watching this element's inline
    // style, where the SDK writes the app's tokens. The theme changes what
    // those tokens resolve to without touching them, so it leaves its own mark
    // there: Swarm then re-reads its light/dark scheme and hands the tokens on
    // to its narrator frame.
    if (css) root.style.setProperty('--agy-frame-theme', `${theme} ${current.seed ?? '-'} ${current.mode}`);
    else root.style.removeProperty('--agy-frame-theme');
    // md3e-web components cache their colors; this is the package's own signal
    // to read the tokens again (a new seed or mode)
    window.dispatchEvent(new Event('theme-change'));
  }

  function onMessage(e) {
    const d = e.data;
    if (!d || e.source !== window.parent || e.source === window) return;
    if (d.type === 'agy-theme-change') {
      answered = true;
      const next = { theme: typeof d.theme === 'string' ? d.theme : null, seed: typeof d.seed === 'string' ? d.seed : null, mode: d.mode === 'light' ? 'light' : 'dark' };
      if (current && next.theme === current.theme && next.seed === current.seed && next.mode === current.mode) {
        // the theme painted from storage: only its fonts may still be missing
        if (needsFonts(next.theme) && !fontsPending) ask();
        return;
      }
      current = next;
      save(current);
      apply();
    } else if (d.type === 'agy-theme-fonts' && Array.isArray(d.fonts) && document.fonts) {
      fontsPending = false;
      if (fontsLoaded.has(d.theme)) return;
      fontsLoaded.add(d.theme);
      for (const f of d.fonts) {
        try {
          const face = new FontFace(f.family, f.buffer, { weight: f.weight, stretch: f.stretch, style: 'normal', display: 'swap' });
          document.fonts.add(face);
          face.load().catch(() => {});
        } catch {
          // the theme still reads on its fallback stack
        }
      }
    }
  }
  window.addEventListener('message', onMessage);

  // ---- Posts written with literal \uXXXX escapes -------------------------------
  // A model that passes its post as a JSON string sometimes escapes it twice,
  // and the board then shows "\u00e9" where an accented letter belongs. Swarm
  // prints a post as it was stored, so the escapes are decoded here, in the
  // text nodes of what the page adds (never inside code: there an escape is
  // meant). Every theme gets this, the app's own included. Swarm clamps a post
  // to two lines by measuring it, which it did on the longer text: measured
  // again.
  const ESCAPE = /\\u([0-9a-fA-F]{4})/g;
  function decodeEscapes(node) {
    if (node.nodeType !== 1 || !node.textContent.includes('\\u')) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const clamps = new Set();
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const value = text.nodeValue;
      if (!value.includes('\\u') || text.parentElement?.closest('code, pre, script, style')) continue;
      const decoded = value.replace(ESCAPE, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      if (decoded === value) continue;
      text.nodeValue = decoded;
      const body = text.parentElement?.closest('.feed .msg-body');
      if (body) clamps.add(body);
    }
    for (const body of clamps) {
      const open = body.classList.contains('open');
      body.classList.add('clamped');
      body.classList.remove('open');
      const overflows = body.scrollHeight > body.clientHeight + 4;
      if (open) body.classList.add('open');
      body.classList.toggle('clamped', overflows);
      body.nextElementSibling?.classList.toggle('hidden', !overflows);
    }
  }
  const escapeObserver = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) decodeEscapes(node);
    }
  });
  function watchEscapes() {
    if (!document.body) return;
    decodeEscapes(document.body);
    escapeObserver.observe(document.body, { childList: true, subtree: true });
  }
  if (document.body) watchEscapes();
  else document.addEventListener('DOMContentLoaded', watchEscapes, { once: true });

  // ---- MD3E: the Live status is the package's <md-loading-indicator> --------
  // Swarm marks "updates automatically" with a pulsing dot. M3 Expressive has
  // a component for exactly that, live activity: the loading indicator. It
  // rests as its determinate shape (one drawn frame, no animation loop), morphs
  // for three steps when new posts arrive, and runs while the board is
  // reconnecting. frames/md3e.css hides the dot it replaces.
  function md3eFrame() {
    if (!customElements.get('md-loading-indicator')) {
      try { bundle.md3e?.(); } catch { return { dispose() {} }; }
      if (!customElements.get('md-loading-indicator')) return { dispose() {} };
    }
    const MORPH_MS = 650 * 3;
    let live = null, indicator = null, still = null, observer = null, timer = 0, mounted = false;
    // At rest the indicator is determinate: one drawn frame, no frame loop
    const make = () => {
      const el = document.createElement('md-loading-indicator');
      el.className = 'agy-live';
      el.setAttribute('size', '24');
      el.setAttribute('progress', '1');
      el.setAttribute('aria-hidden', 'true');   // the label next to it says it
      return el;
    };

    function sync() {
      if (!indicator) return;
      const busy = live.classList.contains('stale') || timer !== 0;
      if (busy) indicator.removeAttribute('progress');
      else if (indicator.getAttribute('progress') !== '1') indicator.setAttribute('progress', '1');
    }
    function onClass() {
      if (live.classList.contains('flash') && !timer) {
        timer = setTimeout(() => { timer = 0; sync(); }, MORPH_MS);
      }
      sync();
    }
    function mount() {
      if (mounted) return;
      live = document.getElementById('live');
      if (!live) return;
      mounted = true;
      indicator = make();
      live.prepend(indicator);
      // "Watching for a swarm", on the empty state: the same mark, still
      const hint = document.querySelector('.empty-hint');
      if (hint) {
        still = make();
        hint.prepend(still);
      }
      observer = new MutationObserver(onClass);
      observer.observe(live, { attributes: true, attributeFilter: ['class'] });
      sync();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();

    return {
      dispose() {
        document.removeEventListener('DOMContentLoaded', mount);
        observer?.disconnect();
        clearTimeout(timer);
        indicator?.remove();
        still?.remove();
        mounted = true;   // a late DOMContentLoaded must not mount after dispose
      },
    };
  }
  const FEATURES = { md3e: md3eFrame };

  function update(nextBundle) {
    bundle = nextBundle;
    apply();
    return api;
  }
  function dispose() {
    window.removeEventListener('message', onMessage);
    document.removeEventListener('DOMContentLoaded', watchEscapes);
    escapeObserver.disconnect();
    for (const feature of features.values()) feature.dispose();
    features.clear();
    document.getElementById('agy-theme-css')?.remove();
    const root = document.documentElement;
    root?.removeAttribute('data-agy-theme');
    root?.removeAttribute('data-agy-seed');
    root?.removeAttribute('data-agy-mode');
    root?.style.removeProperty('--agy-frame-theme');
    delete window.__agyFrameHost;
    delete window.__agyFrameScript;   // the frame script may run here again
  }

  const api = { version: VERSION, update, dispose, get: () => current?.theme ?? null };
  window.__agyFrameHost = api;

  current = read();
  apply();
  // Injected at the start of the document, the stylesheet may have gone on
  // <html> ahead of the frame's own: put it last in <head> once it exists
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { if (window.__agyFrameHost === api) apply(); }, { once: true });
  }
  // The window's host may start after this frame (the injector reaches the
  // targets in any order): ask again until it answers
  ask();
  for (const delay of [400, 1500, 4000]) setTimeout(() => { if (!answered && window.__agyFrameHost === api) ask(); }, delay);
  return api;
}

if (typeof module === 'object' && module.exports) module.exports = agyFrameHost;
