import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { generateIcons } from './make-icon.mjs';
import { ensureFfmpeg } from './ensure-ffmpeg.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await generateIcons(root);
await ensureFfmpeg();
await build({
  entryPoints: [path.join(root, 'electron/main.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(root, 'dist-electron/main.cjs'),
  external: ['electron', 'castv2-client', 'androidtv-remote', 'multicast-dns'],
  sourcemap: true
});
await build({
  entryPoints: [path.join(root, 'electron/preload.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(root, 'dist-electron/preload.cjs'),
  external: ['electron'],
  sourcemap: true
});

const vite = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build'], {
  cwd: root,
  stdio: 'inherit'
});
const code = await new Promise((resolve) => vite.on('exit', resolve));
if (code !== 0) process.exit(code ?? 1);
