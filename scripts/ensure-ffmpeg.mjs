import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'tools', 'ffmpeg');
const exe = path.join(dir, 'ffmpeg.exe');

export async function ensureFfmpeg() {
  if (fs.existsSync(exe) && fs.statSync(exe).size > 1_000_000) return exe;
  fs.mkdirSync(dir, { recursive: true });
  const gz = path.join(dir, 'ffmpeg-win32-x64.gz');
  const mirrors = [
    'https://npmmirror.com/mirrors/ffmpeg-static/b6.0/ffmpeg-win32-x64.gz',
    'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64.gz'
  ];
  let lastError = '';
  for (const url of mirrors) {
    try {
      process.stdout.write(`下载 ffmpeg：${url}\n`);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      fs.writeFileSync(gz, buffer);
      fs.writeFileSync(exe, zlib.gunzipSync(buffer));
      try {
        fs.unlinkSync(gz);
      } catch {
        // keep archive if delete fails
      }
      process.stdout.write(`ffmpeg 已就绪：${exe}\n`);
      return exe;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(`下载 ffmpeg 失败：${lastError}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureFfmpeg().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
