// The Antigravity plugin that carries the keeper (keeper.mjs). Antigravity
// discovers plugins in ~/.gemini/config/plugins/, outside its install folder,
// and starts their sidecars itself at every launch, with its own Node: so the
// native install survives updates with no process of ours left running.
import { cpSync, existsSync, mkdirSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeTree } from './asar.mjs';
import { installDir } from './paths.mjs';

export const PLUGIN = 'antigravity-themes';
export const pluginDir = () => path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN);

// What the keeper needs to build the scripts again after an update
const RUNTIME = ['lib', 'src', 'themes', 'vendor', 'package.json', 'LICENSE', 'NOTICE'];

// Material Symbols Rounded "palette"
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960"><path fill="#6f9fe8" d="M480 -96Q401 -96 331 -126Q261 -156 208 -208Q156 -261 126 -331Q96 -401 96 -480Q96 -560 126 -630Q157 -699 210 -752Q264 -804 336 -834Q407 -864 488 -864Q566 -864 634 -837Q703 -810 754 -763Q805 -716 834 -653Q864 -590 864 -518Q864 -422 797 -355Q730 -288 634 -288H566Q558 -288 552 -283Q546 -278 546 -270Q546 -255 561 -245Q576 -235 576 -192Q576 -155 549 -126Q522 -96 480 -96ZM264 -444Q289 -444 306 -462Q324 -479 324 -504Q324 -529 306 -546Q289 -564 264 -564Q239 -564 222 -546Q204 -529 204 -504Q204 -479 222 -462Q239 -444 264 -444ZM384 -588Q409 -588 426 -606Q444 -623 444 -648Q444 -673 426 -690Q409 -708 384 -708Q359 -708 342 -690Q324 -673 324 -648Q324 -623 342 -606Q359 -588 384 -588ZM576 -588Q601 -588 618 -606Q636 -623 636 -648Q636 -673 618 -690Q601 -708 576 -708Q551 -708 534 -690Q516 -673 516 -648Q516 -623 534 -606Q551 -588 576 -588ZM696 -444Q721 -444 738 -462Q756 -479 756 -504Q756 -529 738 -546Q721 -564 696 -564Q671 -564 654 -546Q636 -529 636 -504Q636 -479 654 -462Q671 -444 696 -444Z"/></svg>
`;

const README = `# Antigravity Themes

Installed by \`antigravity-themes install --native\`. The themes themselves are
written into Antigravity's own files (resources/app); this plugin only keeps
them there. Its one sidecar, the keeper, runs once each time Antigravity
starts:

- when the themes are in place, it exits at once;
- after an Antigravity update, which replaces the app's files, it puts the
  themes back and applies them to the open windows straight away.

Turning this plugin off stops the keeper: the themes then last until the next
Antigravity update. To remove everything, run
\`npx -y @materialwebunofficial/antigravity-themes uninstall\`.
`;

const KEEPER = `// Started by Antigravity with every launch (restart_policy "never": once per
// start). The work is in runtime/lib/keeper.mjs.
import { runKeeper } from '../../runtime/lib/keeper.mjs';

await runKeeper();
`;

export function installPlugin(root, { build, version }) {
  const staging = path.join(installDir(), 'plugin-staging');
  removeTree(staging);
  mkdirSync(path.join(staging, 'sidecars', 'keeper'), { recursive: true });
  mkdirSync(path.join(staging, 'assets'), { recursive: true });
  for (const entry of RUNTIME) {
    const from = path.join(root, entry);
    if (existsSync(from)) cpSync(from, path.join(staging, 'runtime', entry), { recursive: true });
  }
  writeFileSync(path.join(staging, 'runtime', 'build.json'), `${JSON.stringify({ build, version }, null, 2)}\n`);
  writeFileSync(path.join(staging, 'plugin.json'), `${JSON.stringify({
    name: PLUGIN,
    displayName: 'Antigravity Themes',
    description: 'Keeps the Matte, Paper, Nordic and Material 3 Expressive themes installed across Antigravity updates.',
    version,
    logo: 'assets/logo.svg',
    homepage: 'https://github.com/materialwebunofficial/antigravity-themes',
  }, null, 2)}\n`);
  writeFileSync(path.join(staging, 'README.md'), README);
  writeFileSync(path.join(staging, 'assets', 'logo.svg'), LOGO);
  writeFileSync(path.join(staging, 'sidecars', 'keeper', 'sidecar.json'), `${JSON.stringify({
    command: 'node',
    args: ['keeper.mjs'],
    restart_policy: 'never',
    display_name: 'Antigravity Themes keeper',
    description: 'At each start, puts the themes back if an Antigravity update removed them; otherwise exits at once.',
  }, null, 2)}\n`);
  writeFileSync(path.join(staging, 'sidecars', 'keeper', 'keeper.mjs'), KEEPER);

  // Moved in whole (same volume: a rename), so Antigravity never discovers
  // half a plugin. A keeper still running keeps its folder busy: then copy.
  const dest = pluginDir();
  mkdirSync(path.dirname(dest), { recursive: true });
  try {
    if (existsSync(dest)) {
      const old = path.join(installDir(), 'plugin-old');
      removeTree(old);
      renameSync(dest, old);
      removeTree(old);
    }
    renameSync(staging, dest);
  } catch {
    cpSync(staging, dest, { recursive: true, force: true });
    removeTree(staging);
  }
  try { rmdirSync(installDir()); } catch { /* not empty (a background install) or gone */ }
  return dest;
}

export function removePlugin() {
  const dest = pluginDir();
  if (!existsSync(dest)) return null;
  removeTree(dest);
  return dest;
}
