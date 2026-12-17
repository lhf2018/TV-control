import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { generateIcons } from './make-icon.mjs';
import { ensureFfmpeg } from './ensure-ffmpeg.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const selfTest = process.argv.includes('--self-test');
const dlnaLiveTest = process.argv.includes('--dlna-live-test');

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

function waitForPort(port) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const socket = net.connect(port, '127.0.0.1', () => {
        socket.end();
        resolve();
      });
      socket.on('error', () => {
        if (Date.now() - started > 30_000) reject(new Error('界面服务启动超时'));
        else setTimeout(tick, 300);
      });
    };
    tick();
  });
}

const viteBin = path.join(root, 'node_modules/vite/bin/vite.js');
const vite = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {
  cwd: root,
  stdio: 'inherit'
});
try {
  await waitForPort(5173);
} catch (error) {
  vite.kill();
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const electronExe = path.join(root, 'node_modules/electron/dist/electron.exe');
const electronArgs = [root];
if (selfTest) electronArgs.push('--self-test');
if (dlnaLiveTest) electronArgs.push('--dlna-live-test');
const electron = spawn(electronExe, electronArgs, {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    TV_CONTROL_DEV_SERVER: 'http://127.0.0.1:5173',
    TV_CONTROL_ROOT: root,
    TV_CONTROL_SELF_TEST: selfTest ? '1' : '',
    TV_CONTROL_DLNA_LIVE_TEST: dlnaLiveTest ? '1' : ''
  }
});

function shutdown(code) {
  vite.kill();
  process.exit(code ?? 1);
}
electron.on('exit', shutdown);
vite.on('exit', (code) => {
  if (!electron.killed) electron.kill();
  shutdown(code);
});
