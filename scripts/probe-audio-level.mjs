import { spawn } from 'node:child_process';

const ffmpeg = 'G:/code/tv-control/tools/ffmpeg/ffmpeg.exe';
const device = process.argv[2] || 'Virtual audio desktop';

// Play a Windows beep in parallel
spawn('powershell.exe', ['-NoProfile', '-Command', '[console]::Beep(880,800); Start-Sleep -Milliseconds 200; [console]::Beep(988,800)'], {
  windowsHide: true,
  stdio: 'ignore'
});

const child = spawn(
  ffmpeg,
  [
    '-hide_banner',
    '-nostats',
    '-f',
    'dshow',
    '-i',
    `audio=${device}`,
    '-t',
    '2.5',
    '-af',
    'volumedetect',
    '-f',
    'null',
    '-'
  ],
  { windowsHide: true }
);

let err = '';
child.stderr.on('data', (chunk) => {
  err += chunk.toString('utf8');
});
child.on('exit', () => {
  const mean = err.match(/mean_volume:\s*([-0-9.]+)/);
  const max = err.match(/max_volume:\s*([-0-9.]+)/);
  console.log('device', device);
  console.log('mean_volume', mean?.[1] ?? 'n/a');
  console.log('max_volume', max?.[1] ?? 'n/a');
  console.log(err.split(/\r?\n/).filter((line) => /volume|error|Invalid|Could/i.test(line)).join('\n'));
});
