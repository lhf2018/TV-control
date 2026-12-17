import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await build({
  entryPoints: [path.join(root, 'tests/run-unit.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(root, 'dist-electron/unit-test.cjs')
});
const child = spawn(process.execPath, [path.join(root, 'dist-electron/unit-test.cjs')], { stdio: 'inherit' });
const code = await new Promise((resolve) => child.on('exit', resolve));
process.exit(code ?? 1);
