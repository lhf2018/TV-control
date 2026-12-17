import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { app } from 'electron';

const require = createRequire(__filename);

export function resolveFfmpeg(): { ok: true; path: string; source: string } | { ok: false; reason: string } {
  const candidates: Array<{ path: string; source: string }> = [];
  const root = process.env.TV_CONTROL_ROOT || (app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', '..'));
  candidates.push(
    { path: path.join(root, 'tools', 'ffmpeg', 'ffmpeg.exe'), source: 'tools/ffmpeg' },
    { path: path.join(process.resourcesPath || '', 'ffmpeg', 'ffmpeg.exe'), source: 'resources/ffmpeg' }
  );
  try {
    const bundled = require('ffmpeg-static') as string | null;
    if (bundled) candidates.push({ path: bundled, source: 'ffmpeg-static' });
  } catch {
    // optional dependency
  }
  for (const item of candidates) {
    if (item.path && fs.existsSync(item.path)) return { ok: true, path: item.path, source: item.source };
  }
  return { ok: false, reason: '没有找到 ffmpeg。请先安装依赖里的 ffmpeg-static，或把 ffmpeg.exe 放到 tools/ffmpeg。' };
}
