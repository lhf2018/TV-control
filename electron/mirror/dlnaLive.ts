import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { screen } from 'electron';
import type { QualityMode } from '../../shared/constants';
import { QUALITY_PROFILES } from '../../shared/constants';
import type { CaptureSource, CommandResult, TvDevice } from '../../shared/types';
import { findService, playTransport, setAvTransportUri, stopTransport, transportInfo } from '../dlna/client';
import type { DiscoveryManager } from '../discovery/manager';
import type { LanServer } from '../server/lanServer';
import { resolveFfmpeg } from './ffmpegPath';

export interface DlnaLiveOptions {
  deviceId: string;
  sourceId: string;
  width: number;
  height: number;
  fps: number;
  mode: QualityMode;
  audio: boolean;
  preferNvenc: boolean;
}

export interface DlnaLiveStatus {
  active: boolean;
  phase: 'idle' | 'starting' | 'pushing' | 'error';
  message: string;
  streamUrl?: string;
  mime?: string;
  encoder?: string;
  capture?: string;
  deviceName?: string;
  startedAt?: number;
  bytesPushed?: number;
  viewers?: number;
}

interface LiveSession {
  token: string;
  process: ChildProcess;
  mime: string;
  streamPath: string;
  encoder: string;
  capture: string;
  device: TvDevice;
  startedAt: number;
  bytesPushed: number;
  clients: Set<http.ServerResponse>;
  chunks: Buffer[];
  chunkBytes: number;
  stderr: string;
}

const MAX_BUFFER = 2_000_000;

export class DlnaLiveCaster {
  private session: LiveSession | null = null;
  private status: DlnaLiveStatus = { active: false, phase: 'idle', message: '还没有 DLNA 桌面直投' };
  private listeners = new Set<(status: DlnaLiveStatus) => void>();

  constructor(
    private discovery: DiscoveryManager,
    private server: LanServer,
    private log: (line: string) => void
  ) {}

  onStatus(listener: (status: DlnaLiveStatus) => void): void {
    this.listeners.add(listener);
  }

  current(): DlnaLiveStatus {
    return { ...this.status, viewers: this.session?.clients.size ?? 0, bytesPushed: this.session?.bytesPushed ?? 0 };
  }

  private publish(partial: Partial<DlnaLiveStatus>): void {
    this.status = {
      ...this.status,
      ...partial,
      viewers: this.session?.clients.size ?? 0,
      bytesPushed: this.session?.bytesPushed ?? 0
    };
    for (const listener of this.listeners) listener(this.current());
  }

  async start(options: DlnaLiveOptions, source: CaptureSource): Promise<CommandResult & { status: DlnaLiveStatus }> {
    const device = this.discovery.get(options.deviceId);
    if (!device) return { ok: false, message: '没有这台已发现的设备。', status: this.current() };
    if (!device.capabilities.dlnaLiveDesktop) {
      return { ok: false, message: device.capabilities.dlnaLiveDesktopReason || '这台设备不能做 DLNA 桌面直投。', status: this.current() };
    }
    const ffmpeg = resolveFfmpeg();
    if (!ffmpeg.ok) return { ok: false, message: ffmpeg.reason, status: this.current() };

    await this.stopInternal('正在切换到新的 DLNA 直投');
    this.publish({ active: true, phase: 'starting', message: '正在采集桌面并推给电视…', deviceName: device.name });

    const profile = QUALITY_PROFILES.find((item) => item.id === options.mode) ?? QUALITY_PROFILES[1];
    const token = randomBytes(16).toString('hex');
    const args = this.buildArgs(options, source, profile.startBitrate, options.preferNvenc);
    this.log(`DLNA 直投启动：${path.basename(ffmpeg.path)} ${args.join(' ')}`);

    let child: ChildProcess;
    try {
      child = spawn(ffmpeg.path, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.publish({ active: false, phase: 'error', message });
      return { ok: false, message, status: this.current() };
    }
    if (!child.stdout || !child.stderr) {
      child.kill();
      this.publish({ active: false, phase: 'error', message: 'ffmpeg 进程没有标准输出管道' });
      return { ok: false, message: 'ffmpeg 进程没有标准输出管道', status: this.current() };
    }

    const session: LiveSession = {
      token,
      process: child,
      mime: 'video/mpeg',
      streamPath: `/live/${token}/stream.ts`,
      encoder: options.preferNvenc ? 'h264_nvenc' : 'libx264',
      capture: args.includes('gdigrab') ? 'gdigrab' : 'unknown',
      device,
      startedAt: Date.now(),
      bytesPushed: 0,
      clients: new Set(),
      chunks: [],
      chunkBytes: 0,
      stderr: ''
    };
    this.session = session;
    this.server.setLiveHandler(token, (req, res) => this.serve(session, req, res));

    child.stdout.on('data', (chunk: Buffer) => this.pushChunk(session, chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      session.stderr = `${session.stderr}${chunk.toString('utf8')}`.slice(-8000);
    });
    child.on('exit', (code, signal) => {
      if (this.session !== session) return;
      const detail = session.stderr.split(/\r?\n/).filter(Boolean).slice(-4).join('；') || `退出码 ${code ?? signal}`;
      this.log(`DLNA 直投采集结束：${detail}`);
      void this.stopInternal(`桌面采集已停止：${detail}`);
    });

    await sleep(1200);
    if (!this.session || this.session !== session) {
      return { ok: false, message: this.status.message || '采集没有启动起来。', status: this.current() };
    }
    if (session.bytesPushed < 1024) {
      if (options.preferNvenc) {
        this.log('NVENC 推流没有产出数据，改用软件编码重试');
        await this.stopInternal('切换编码器');
        return this.start({ ...options, preferNvenc: false }, source);
      }
      await this.stopInternal(session.stderr || 'ffmpeg 没有输出画面数据');
      return { ok: false, message: this.status.message, status: this.current() };
    }

    const streamUrl = `${this.server.info().pageUrl.replace(/\/$/, '')}${session.streamPath}`;
    const av = findService(device.upnpServices, 'AVTransport');
    if (!av) {
      await this.stopInternal('设备没有 AVTransport');
      return { ok: false, message: '设备没有 AVTransport。', status: this.current() };
    }

    try {
      await setAvTransportUri(av, streamUrl, `电脑桌面 · ${device.name}`, session.mime);
      await playTransport(av);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.stopInternal(message);
      return { ok: false, message: `电视拒绝播放桌面流：${message}`, status: this.current() };
    }

    this.discovery.remember(device.id);
    this.publish({
      active: true,
      phase: 'pushing',
      message: `已把桌面推到「${device.name}」。这是 DLNA 推流，不是原生镜像，延迟通常比浏览器 WebRTC 更高。`,
      streamUrl,
      mime: session.mime,
      encoder: session.encoder,
      capture: session.capture,
      deviceName: device.name,
      startedAt: session.startedAt
    });
    this.log(`已向 ${device.address} 发送 DLNA 桌面流 ${streamUrl}`);
    return { ok: true, message: this.status.message, status: this.current() };
  }

  async stop(): Promise<CommandResult & { status: DlnaLiveStatus }> {
    await this.stopInternal('已停止 DLNA 桌面直投');
    return { ok: true, message: this.status.message, status: this.current() };
  }

  private async stopInternal(message: string): Promise<void> {
    const session = this.session;
    this.session = null;
    if (session) {
      this.server.clearLiveHandler(session.token);
      for (const client of session.clients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      session.clients.clear();
      try {
        session.process.kill('SIGKILL');
      } catch {
        // ignore
      }
      const av = findService(session.device.upnpServices, 'AVTransport');
      if (av) {
        try {
          await stopTransport(av);
        } catch {
          // TV may already have stopped
        }
      }
    }
    this.publish({
      active: false,
      phase: message.includes('失败') || message.includes('拒绝') || message.includes('没有') ? 'error' : 'idle',
      message,
      streamUrl: undefined
    });
  }

  private pushChunk(session: LiveSession, chunk: Buffer): void {
    session.bytesPushed += chunk.length;
    session.chunks.push(chunk);
    session.chunkBytes += chunk.length;
    while (session.chunkBytes > MAX_BUFFER && session.chunks.length > 1) {
      const removed = session.chunks.shift();
      if (removed) session.chunkBytes -= removed.length;
    }
    for (const client of [...session.clients]) {
      const ok = client.write(chunk);
      if (!ok) client.once('drain', () => undefined);
    }
    if (session.bytesPushed === chunk.length || session.bytesPushed % (2 * 1024 * 1024) < chunk.length) {
      this.publish({});
    }
  }

  private serve(session: LiveSession, req: http.IncomingMessage, res: http.ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': session.mime,
      'Cache-Control': 'no-store, no-cache',
      Connection: 'keep-alive',
      'Transfer-Encoding': 'chunked',
      'contentFeatures.dlna.org': 'DLNA.ORG_PN=MPEG_TS_SD_EU_ISO;DLNA.ORG_OP=00;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
      'transferMode.dlna.org': 'Streaming'
    });
    for (const chunk of session.chunks) res.write(chunk);
    session.clients.add(res);
    this.publish({});
    const cleanup = () => {
      session.clients.delete(res);
      this.publish({});
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  }

  private buildArgs(options: DlnaLiveOptions, source: CaptureSource, bitrate: number, useNvenc: boolean): string[] {
    const fps = Math.max(10, Math.min(options.fps, 60));
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-y'];
    if (source.type === 'screen') {
      const display = screen.getAllDisplays().find((item) => String(item.id) === source.displayId) ?? screen.getPrimaryDisplay();
      const width = Math.round(display.bounds.width * display.scaleFactor);
      const height = Math.round(display.bounds.height * display.scaleFactor);
      const left = Math.round(display.bounds.x * display.scaleFactor);
      const top = Math.round(display.bounds.y * display.scaleFactor);
      args.push(
        '-f',
        'gdigrab',
        '-framerate',
        String(fps),
        '-offset_x',
        String(left),
        '-offset_y',
        String(top),
        '-video_size',
        `${width}x${height}`,
        '-draw_mouse',
        '1',
        '-i',
        'desktop'
      );
    } else {
      args.push('-f', 'gdigrab', '-framerate', String(fps), '-draw_mouse', '1', '-i', `title=${source.name}`);
    }

    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');

    const scale = `scale=${options.width}:${options.height}:force_original_aspect_ratio=decrease,pad=${options.width}:${options.height}:(ow-iw)/2:(oh-ih)/2`;
    args.push('-filter:v', scale, '-pix_fmt', 'yuv420p');

    if (useNvenc) {
      args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-tune', 'll', '-rc', 'cbr', '-b:v', String(bitrate), '-maxrate', String(bitrate), '-bufsize', String(Math.round(bitrate / 2)));
    } else {
      args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-b:v', String(bitrate), '-maxrate', String(bitrate), '-bufsize', String(Math.round(bitrate / 2)));
    }
    args.push('-g', String(fps), '-keyint_min', String(fps), '-c:a', 'aac', '-b:a', '128k', '-shortest', '-f', 'mpegts', 'pipe:1');
    return args;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function probeNvenc(ffmpegPath: string): Promise<boolean> {
  const tmp = path.join(os.tmpdir(), `tv-control-nvenc-${process.pid}.nfo`);
  return new Promise((resolve) => {
    const child = spawn(
      ffmpegPath,
      ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=0.2', '-c:v', 'h264_nvenc', '-f', 'null', '-'],
      { windowsHide: true }
    );
    let err = '';
    child.stderr.on('data', (chunk) => {
      err += chunk.toString('utf8');
    });
    child.on('exit', (code) => {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore
      }
      resolve(code === 0 && !/not available|cannot load|Unsupported/i.test(err));
    });
  });
}

export async function readTransportHint(device: TvDevice): Promise<string> {
  const av = findService(device.upnpServices, 'AVTransport');
  if (!av) return '没有 AVTransport';
  try {
    const info = await transportInfo(av);
    return info.state || '未报告';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
