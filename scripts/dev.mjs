import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createServer } from 'vite';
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

const vite = await createServer({
  root,
  server: { host: '127.0.0.1', port: 5173, strictPort: false, open: false }
});
try {
  await vite.listen();
} catch (error) {
  await vite.close();
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
const address = vite.httpServer.address();
const devServer = `http://127.0.0.1:${address.port}`;
console.log(`界面服务已启动：${devServer}`);

const electronExe = path.join(root, 'node_modules/electron/dist/electron.exe');
const electronArgs = [root];
if (selfTest) electronArgs.push('--self-test');
if (dlnaLiveTest) electronArgs.push('--dlna-live-test');
const electronEnv = {
  ...process.env,
  TV_CONTROL_DEV_SERVER: devServer,
  TV_CONTROL_ROOT: root,
  TV_CONTROL_SELF_TEST: selfTest ? '1' : '',
  TV_CONTROL_DLNA_LIVE_TEST: dlnaLiveTest ? '1' : ''
};
delete electronEnv.ELECTRON_RUN_AS_NODE;
const electron = spawn(electronExe, electronArgs, {
  cwd: root,
  stdio: 'inherit',
  env: electronEnv
});

let stopping = false;
async function shutdown(code) {
  if (stopping) return;
  stopping = true;
  if (electron.exitCode === null && !electron.killed) electron.kill();
  await vite.close();
  process.exit(code ?? 1);
}
electron.on('exit', shutdown);
electron.on('error', (error) => {
  console.error(`程序启动失败：${error.message}`);
  void shutdown(1);
});
process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
