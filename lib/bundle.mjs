// Builds the scripts that run inside Antigravity.
//
// pageScript: the window's script. The vendored md3e-web components, the
// theme modules and the theme host, started with a bundle read from
// themes/index.json (each theme's CSS, its fonts as base64, and the choices
// in the Theme menu).
//
// frameScript: the script for sidecar frames (Swarm and other plugin panes,
// cross-origin plugin:// iframes). Only the frame host and each theme's frame
// stylesheet: a frame never parses the window's CSS, components or fonts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The components come first: the indicator modules need them defined.
const MODULES = [
  'vendor/md3e/components.js',
  'src/context-card.js',
  'src/turn-tokens.js',
  'src/loading-indicator.js',
  'src/progress-indicators.js',
  'src/code-tools.js',
  'src/theme-host.js',
];

// What <md-loading-indicator> needs out of vendor/md3e/components.js (its
// modules sit there in dependency order, one "// ---- name ----" block each)
const FRAME_COMPONENT = 'components/md-loading-indicator.js';

const readThemes = (themesDir, map) => {
  const out = {};
  for (const [id, files] of Object.entries(map ?? {})) {
    out[id] = [].concat(files).map((file) => readFileSync(path.join(themesDir, file), 'utf8')).join('\n');
  }
  return out;
};

export function loadBundle(root = ROOT) {
  const themesDir = path.join(root, 'themes');
  const index = JSON.parse(readFileSync(path.join(themesDir, 'index.json'), 'utf8'));
  const fonts = {};
  for (const [id, list] of Object.entries(index.fonts ?? {})) {
    fonts[id] = list.map(({ file, ...descriptors }) => ({
      ...descriptors,
      data: readFileSync(path.join(themesDir, file)).toString('base64'),
    }));
  }
  return { default: index.default, themes: readThemes(themesDir, index.themes), fonts, ripple: index.ripple ?? [], options: index.options };
}

// On a new document the script runs before the parser has created <html>,
// so it waits for that element; the host then waits for the rest itself.
// The same script can reach a document twice (the native install and a
// background process on the same version, or a reconnect): the second run
// stops at the flag instead of evaluating it all again. A host clears the
// flag when it is disposed.
const hashOf = (text) => JSON.stringify(createHash('sha1').update(text).digest('hex').slice(0, 12));
const whenRooted = (body, flag, hash = hashOf(body)) => `(() => {
if (window.${flag} === ${hash}) return;
window.${flag} = ${hash};
const start = () => {
${body}
};
if (document.documentElement) start();
else new MutationObserver((_, observer) => {
  if (!document.documentElement) return;
  observer.disconnect();
  start();
}).observe(document, { childList: true });
})();`;

export function pageScript(root = ROOT) {
  const parts = MODULES.map((file) => readFileSync(path.join(root, file), 'utf8'));
  return whenRooted(`${parts.join('\n;')}
;agyThemeHost(${JSON.stringify(loadBundle(root))});`, '__agyPageScript');
}

// The component modules up to and including the one asked for, as a function
// body that defines the element. Run only when a theme needs it.
function componentSlice(root, last) {
  const source = readFileSync(path.join(root, 'vendor/md3e/components.js'), 'utf8');
  const first = source.indexOf('\n// ---- ');
  const marker = `\n// ---- ${last} ----`;
  const at = source.indexOf(marker);
  if (first < 0 || at < 0) throw new Error(`vendor/md3e/components.js has no module ${last}`);
  const next = source.indexOf('\n// ---- ', at + marker.length);
  return `'use strict';\nconst __md3e = {};${source.slice(first, next < 0 ? source.lastIndexOf('})();') : next)}`;
}

export function frameScript(root = ROOT) {
  const themesDir = path.join(root, 'themes');
  const index = JSON.parse(readFileSync(path.join(themesDir, 'index.json'), 'utf8'));
  const host = readFileSync(path.join(root, 'src/frame-host.js'), 'utf8');
  const bundle = JSON.stringify({ frames: readThemes(themesDir, index.frames), fonts: Object.keys(index.fonts ?? {}) });
  return whenRooted(`${host}
;agyFrameHost(Object.assign(${bundle}, { md3e: () => {
${componentSlice(root, FRAME_COMPONENT)}
} }));`, '__agyFrameScript');
}

// Sidecar frames are served from this scheme (the app's customScheme.js)
export const FRAME_SCHEME = 'plugin://';
export const isFrameUrl = (url) => typeof url === 'string' && url.startsWith(FRAME_SCHEME);

// Undoes everything the scripts did in that window or frame
export const REMOVE_SCRIPT = `(() => {
  window.__agyThemeHost?.dispose();
  window.__agyFrameHost?.dispose();
  document.getElementById('agy-theme-css')?.remove();
  document.documentElement?.removeAttribute('data-agy-theme');
})();`;

// The theme host's version and theme in a window (or the frame host's in a
// sidecar frame), or null without one
export const PROBE_SCRIPT = `JSON.stringify(window.__agyThemeHost ? { version: window.__agyThemeHost.version, theme: window.__agyThemeHost.get() } : window.__agyFrameHost ? { version: window.__agyFrameHost.version, theme: window.__agyFrameHost.get(), frame: true } : null)`;

export const selectScript = (key) => `(() => {
  const host = window.__agyThemeHost;
  if (!host) return 'no-host';
  if (!host.options().some((o) => o.key === ${JSON.stringify(key)})) return 'unknown';
  host.select(${JSON.stringify(key)});
  return 'ok';
})()`;
