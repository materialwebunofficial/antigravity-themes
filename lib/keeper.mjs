// The keeper: a one-shot sidecar that Antigravity starts with every launch,
// from the plugin this tool installs (~/.gemini/config/plugins/
// antigravity-themes, outside the app's install folder, so an update leaves it
// alone). It keeps the native install in place:
//
// - everything current (the usual start): it exits at once;
// - an Antigravity update replaced resources/ and resources/app with it: it
//   extracts the new app.asar and patches it for the next start, and, since
//   this start ran without the patch, themes the open windows over the app's
//   DevTools port and keeps them themed until the app closes;
// - the patch holds an older build of the scripts: it patches again and
//   applies the new scripts to the open windows once.
//
// Antigravity runs it with its own Node (ELECTRON_RUN_AS_NODE). Its log is
// keeper.log in the sidecar's data folder.
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, pageScript, frameScript } from './bundle.mjs';
import { appState, ensureApp, patchApp } from './native.mjs';
import { evaluateEverywhere, scriptFor, watch } from './injector.mjs';
import { appResourcesDir, installDir } from './paths.mjs';

// Run by the app, the keeper is the app's own executable in Node mode.
// AGY_THEMES_RESOURCES points elsewhere (tests).
export function resourcesDir() {
  if (process.env.AGY_THEMES_RESOURCES) return process.env.AGY_THEMES_RESOURCES;
  const exe = process.execPath;
  if (/^antigravity(\.exe)?$/i.test(path.basename(exe))) return path.join(path.dirname(exe), 'resources');
  return appResourcesDir();
}

function logger() {
  const dir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || installDir();
  const file = path.join(dir, 'keeper.log');
  try {
    mkdirSync(dir, { recursive: true });
    if (statSync(file).size > 256 * 1024) writeFileSync(file, '');
  } catch { /* no log yet */ }
  return (line) => {
    const entry = `${new Date().toISOString()} ${line}`;
    console.log(entry);
    try { appendFileSync(file, `${entry}\n`); } catch { /* read-only data folder: stdout only */ }
  };
}

export async function runKeeper(root = ROOT) {
  const log = logger();
  try {
    const { build } = JSON.parse(readFileSync(path.join(root, 'build.json'), 'utf8'));
    const resources = resourcesDir();
    const state = appState(resources);
    if (state.extractedVersion && state.extractedVersion === state.appVersion && state.stamp?.build === build) {
      log(`current: app ${state.appVersion}, build ${build}`);
      return;
    }
    const page = pageScript(root), frame = frameScript(root);
    const extracted = ensureApp(resources);
    patchApp(state.appDir, { page, frame, build });
    log(`${extracted ? 'extracted and patched' : 'patched'} app ${appState(resources).appVersion} with build ${build}`);
    const scripts = scriptFor({ page, frame });
    if (!extracted) {
      const results = await evaluateEverywhere(scripts).catch((err) => { log(`not applied to the open windows: ${err.message}`); return []; });
      if (results.length) log(`applied to ${results.filter((r) => !r.error).length} open window(s)`);
      return;
    }
    // This start loaded the app without the patch
    await new Promise((resolve) => watch({ getSource: () => scripts, log, onGone: resolve }));
    log('app closed');
  } catch (err) {
    log(`failed: ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}
