import { execFile } from 'node:child_process';

export function runFile(
  file: string,
  args: string[],
  timeout = 8000
): Promise<{ ok: true; stdout: string } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const message = `${stderr || ''} ${error.message || ''}`.trim().slice(0, 500);
        resolve({ ok: false, error: message || '命令执行失败' });
        return;
      }
      resolve({ ok: true, stdout: String(stdout) });
    });
  });
}
