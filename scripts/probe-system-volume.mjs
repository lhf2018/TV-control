import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const tsx = path.join(root, '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');

const child = spawn(
  process.execPath,
  [
    tsx,
    '--eval',
    `
import { getSystemVolume, adjustSystemVolume } from './electron/system/volume.ts';
async function main() {
  const before = await getSystemVolume();
  console.log('before', before);
  const up = await adjustSystemVolume(5);
  console.log('up', up);
  const down = await adjustSystemVolume(-5);
  console.log('restored', down);
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
`
  ],
  { cwd: path.join(root, '..'), stdio: 'inherit', windowsHide: true }
);

child.on('exit', (code) => process.exit(code ?? 1));
