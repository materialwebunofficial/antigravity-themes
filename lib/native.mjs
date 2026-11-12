// The native install: the scripts are written into Antigravity's own files,
// so no process has to stay running.
//
// - resources/app is the app extracted from resources/app.asar. Electron loads
//   that folder ahead of the archive, so the archive itself stays the app's
//   own and an update can replace it.
// - dist/preload.js runs in every window: it evaluates the page script in the
//   window's main world.
// - dist/main.js gets a listener for sidecar frames. A preload does not run in
//   subframes, and a sidecar pane (Swarm) is a cross-origin plugin:// iframe,
//   so the main process evaluates the frame script in it as soon as its
//   document commits.
// - agy-themes.json in resources/app records which build of the scripts is in
//   it and which app version it came from, for the keeper (keeper.mjs).
//
// Each patch is everything after its marker line: patching again replaces it,
// and cutting the file at the marker restores the original.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FRAME_SCHEME } from './bundle.mjs';
import { extract, readFile, removeTree, rewrite } from './asar.mjs';

export const PRELOAD_MARKER = '// Antigravity Native Theme Injection (Zero background processes)';
export const MAIN_MARKER = '// Antigravity Native Theme Injection: sidecar frames';
const STAMP = 'agy-themes.json';
const PATCHED = { 'dist/preload.js': PRELOAD_MARKER, 'dist/main.js': MAIN_MARKER };

export const buildId = (page, frame) => createHash('sha1').update(page).update('\0').update(frame).digest('hex').slice(0, 16);

// The text before the marker: the file as the app shipped it
export function cut(text, marker) {
  const at = text.indexOf(marker);
  return at === -1 ? text : `${text.slice(0, at).trimEnd()}\n`;
}

function patchFile(file, marker, block) {
  writeFileSync(file, `${cut(readFileSync(file, 'utf8'), marker)}\n\n${marker}\n${block}\n`, 'utf8');
}

const preloadBlock = (page) => `(function() {
  try {
    const electron = require('electron');
    if (electron && electron.webFrame && typeof electron.webFrame.executeJavaScript === 'function') {
      electron.webFrame.executeJavaScript(${JSON.stringify(page)});
    }
  } catch (err) {
    console.error('[antigravity-themes] Injection error:', err);
  }
})();`;

const mainBlock = (frame) => `(function() {
  try {
    const { app, webFrameMain } = require('electron');
    const source = ${JSON.stringify(frame)};
    app.on('web-contents-created', (_event, contents) => {
      contents.on('did-frame-navigate', (_e, url, _code, _status, isMainFrame, processId, routingId) => {
        if (isMainFrame || typeof url !== 'string' || !url.startsWith(${JSON.stringify(FRAME_SCHEME)})) return;
        try {
          const frame = webFrameMain.fromId(processId, routingId);
          if (frame) frame.executeJavaScript(source).catch(() => {});
        } catch (err) {
          // the frame went away while its document was committing
        }
      });
    });
  } catch (err) {
    console.error('[antigravity-themes] Frame injection error:', err);
  }
})();`;

const readJson = (file) => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
};

// appDir: the extracted app (resources/app)
export function patchApp(appDir, { page, frame, build = buildId(page, frame) }) {
  const preload = path.join(appDir, 'dist', 'preload.js');
  const main = path.join(appDir, 'dist', 'main.js');
  patchFile(preload, PRELOAD_MARKER, preloadBlock(page));
  patchFile(main, MAIN_MARKER, mainBlock(frame));
  const appVersion = readJson(path.join(appDir, 'package.json'))?.version ?? null;
  writeFileSync(path.join(appDir, STAMP), `${JSON.stringify({ build, appVersion }, null, 2)}\n`);
  return { preload, main, build, appVersion };
}

// What is installed: the app's version (in its archive), the extracted copy's
// version, and the stamp of the scripts in it
export function appState(resources) {
  const archive = path.join(resources, 'app.asar');
  const appDir = path.join(resources, 'app');
  let appVersion = null;
  try { appVersion = JSON.parse(readFile(archive, 'package.json')).version; } catch { /* no archive */ }
  return {
    archive,
    appDir,
    appVersion,
    extractedVersion: readJson(path.join(appDir, 'package.json'))?.version ?? null,
    stamp: readJson(path.join(appDir, STAMP)),
  };
}

// resources/app from the app's archive, unless it already holds this version.
// Extracted beside it and swapped in, so the app never finds half a folder.
// Returns true when it was (re)extracted.
export function ensureApp(resources) {
  const state = appState(resources);
  if (!state.appVersion) throw new Error(`${state.archive} was not found or is not an app archive`);
  if (state.extractedVersion === state.appVersion) return false;
  const fresh = `${state.appDir}.agy-new`;
  removeTree(fresh);
  extract(state.archive, fresh);
  for (const [file, marker] of Object.entries(PATCHED)) {   // an archive patched by an earlier install
    const full = path.join(fresh, file);
    if (existsSync(full)) writeFileSync(full, cut(readFileSync(full, 'utf8'), marker), 'utf8');
  }
  if (existsSync(state.appDir)) {
    const old = `${state.appDir}.agy-old`;
    removeTree(old);
    renameSync(state.appDir, old);
    renameSync(fresh, state.appDir);
    removeTree(old);
  } else {
    renameSync(fresh, state.appDir);
  }
  return true;
}

// Earlier builds of this tool (before 1.0.13) also patched app.asar itself:
// put the app's own preload and main back in it. Returns true when it did.
export function restoreArchive(resources) {
  const archive = path.join(resources, 'app.asar');
  if (!existsSync(archive)) return false;
  const replacements = {};
  for (const [file, marker] of Object.entries(PATCHED)) {
    const text = readFile(archive, file).toString('utf8');
    if (text.includes(marker)) replacements[file] = Buffer.from(cut(text, marker), 'utf8');
  }
  if (!Object.keys(replacements).length) return false;
  rewrite(archive, replacements);
  return true;
}

// The app's preload and main without the patches, in place (uninstalling
// while the app runs: it keeps loading this folder until it restarts)
export function unpatchApp(appDir) {
  for (const [file, marker] of Object.entries(PATCHED)) {
    const full = path.join(appDir, file);
    if (existsSync(full)) writeFileSync(full, cut(readFileSync(full, 'utf8'), marker), 'utf8');
  }
  removeTree(path.join(appDir, STAMP));
}

// app.asar.patched (and its .unpacked folder) from the hand-made builds that
// preceded the keeper: unused, and holding an old copy of the app
export function removeLegacyArchive(resources) {
  const legacy = path.join(resources, 'app.asar.patched');
  if (!existsSync(legacy)) return false;
  let ours = false;
  try { ours = readFile(legacy, 'dist/preload.js').toString('utf8').includes(PRELOAD_MARKER); } catch { /* not an archive */ }
  if (!ours) return false;
  removeTree(legacy);
  removeTree(`${legacy}.unpacked`);
  return true;
}
