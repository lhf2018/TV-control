import { spawn } from 'node:child_process';

const ffmpeg = 'G:/code/tv-control/tools/ffmpeg/ffmpeg.exe';
const audio = process.argv[2] || 'Virtual audio desktop';

const args = [
  '-hide_banner',
  '-loglevel',
  'warning',
  '-y',
  '-f',
  'gdigrab',
  '-framerate',
  '15',
  '-offset_x',
  '0',
  '-offset_y',
  '0',
  '-video_size',
  '1280x720',
  '-draw_mouse',
  '0',
  '-i',
  'desktop',
  '-f',
  'dshow',
  '-rtbufsize',
  '100M',
  '-thread_queue_size',
  '1024',
  '-i',
  `audio=${audio}`,
  '-filter:v',
  'scale=640:360',
  '-filter:a',
  'volume=1.0',
  '-pix_fmt',
  'yuv420p',
  '-c:v',
  'libx264',
  '-preset',
  'ultrafast',
  '-tune',
  'zerolatency',
  '-b:v',
  '1000k',
  '-g',
  '15',
  '-c:a',
  'aac',
  '-b:a',
  '128k',
  '-shortest',
  '-f',
  'mpegts',
  'pipe:1'
];

const started = Date.now();
const child = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let bytes = 0;
let firstAt = 0;
let err = '';

child.stdout.on('data', (chunk) => {
  bytes += chunk.length;
  if (!firstAt) {
    firstAt = Date.now() - started;
    console.log('first_bytes_ms', firstAt, 'size', chunk.length);
  }
});
child.stderr.on('data', (c) => {
  err += c.toString('utf8');
});

setTimeout(() => {
  console.log('at_1200ms_bytes', bytes);
}, 1200);
setTimeout(() => {
  console.log('at_4000ms_bytes', bytes);
  console.log('stderr_tail', err.slice(-800) || '(empty)');
  child.kill('SIGKILL');
}, 4500);

child.on('exit', (code, signal) => {
  console.log('exit', code, signal, 'total_bytes', bytes, 'first_ms', firstAt || 'never');
});
