import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MediaItem, MediaKind, MediaStatus, TvDevice } from '../../shared/types';
import { GoogleCastSession } from '../cast/googleCast';
import { findService, playTransport, positionInfo, setAvTransportUri, stopTransport, transportInfo } from '../dlna/client';
import type { DiscoveryManager } from '../discovery/manager';
import type { LanServer } from '../server/lanServer';

const MIME: Record<string, { kind: MediaKind; mime: string; warning?: string }> = {
  '.mp4': { kind: 'video', mime: 'video/mp4' },
  '.m4v': { kind: 'video', mime: 'video/mp4' },
  '.mov': { kind: 'video', mime: 'video/quicktime', warning: 'MOV 很多电视不认识。失败时请换成 H.264/AAC 的 MP4。' },
  '.mkv': { kind: 'video', mime: 'video/x-matroska', warning: 'MKV 经常不被 DLNA 电视接受。本程序不会自动转码。' },
  '.webm': { kind: 'video', mime: 'video/webm', warning: 'WebM 很多电视不支持。' },
  '.avi': { kind: 'video', mime: 'video/x-msvideo', warning: 'AVI 兼容性差，失败时请换 MP4。' },
  '.jpg': { kind: 'image', mime: 'image/jpeg' },
  '.jpeg': { kind: 'image', mime: 'image/jpeg' },
  '.png': { kind: 'image', mime: 'image/png' },
  '.gif': { kind: 'image', mime: 'image/gif' },
  '.bmp': { kind: 'image', mime: 'image/bmp', warning: 'BMP 很多电视不显示。' },
  '.mp3': { kind: 'audio', mime: 'audio/mpeg' },
  '.m4a': { kind: 'audio', mime: 'audio/mp4' },
  '.aac': { kind: 'audio', mime: 'audio/aac' },
  '.wav': { kind: 'audio', mime: 'audio/wav' },
  '.flac': { kind: 'audio', mime: 'audio/flac', warning: '部分电视不支持 FLAC。' }
};

export function describeFile(filePath: string): MediaItem | { error: string } {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return { error: '文件不存在' };
  const found = MIME[path.extname(filePath).toLowerCase()];
  if (!found) return { error: `${path.basename(filePath)} 不是支持的媒体格式` };
  return {
    id: randomBytes(16).toString('hex'),
    name: path.basename(filePath),
    path: filePath,
    kind: found.kind,
    mime: found.mime,
    warning: found.warning
  };
}

export class MediaController {
  private queue: MediaItem[] = [];
  private index = 0;
  private device: TvDevice | null = null;
  private protocol: 'dlna' | 'cast' | null = null;
  private castSession: GoogleCastSession | null = null;
  private sawPlaying = false;
  private timer: NodeJS.Timeout | null = null;
  private userStop = false;
  private status: MediaStatus = { active: false, message: '还没有投放' };
  private listeners = new Set<(status: MediaStatus) => void>();

  constructor(
    private discovery: DiscoveryManager,
    private server: LanServer,
    private log: (line: string) => void
  ) {}

  onStatus(listener: (status: MediaStatus) => void): void {
    this.listeners.add(listener);
  }

  current(): MediaStatus {
    return this.status;
  }

  private publish(status: MediaStatus): void {
    this.status = status;
    for (const listener of this.listeners) listener(status);
  }

  async cast(deviceId: string, transport: 'dlna' | 'cast', items: MediaItem[]): Promise<MediaStatus> {
    const device = this.discovery.get(deviceId);
    if (!device) return this.fail('没有这台已发现的设备。');
    if (!items.length) return this.fail('播放列表是空的。');
    if (transport === 'dlna' && !device.capabilities.dlnaMedia) return this.fail(device.capabilities.dlnaMediaReason);
    if (transport === 'cast' && !device.capabilities.googleCastMedia) return this.fail(device.capabilities.googleCastReason);
    if (transport === 'cast' && !device.cast?.port) return this.fail('mDNS 没有提供 Google Cast 端口，不会猜测端口。');
    await this.stopInternal(false);
    this.device = device;
    this.protocol = transport;
    this.queue = items;
    this.index = 0;
    this.userStop = false;
    this.server.clearMedia();
    for (const item of items) this.server.setMedia(item.id, item.path, item.mime);
    try {
      if (transport === 'cast') {
        const session = new GoogleCastSession(device.address, device.cast!.port);
        await session.connect();
        this.castSession = session;
      }
      await this.playIndex();
      this.timer = setInterval(() => void this.poll(), 2000);
      return this.status;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`媒体投放失败：${message}`);
      return this.fail(message);
    }
  }

  async control(command: 'play' | 'pause' | 'stop' | 'next' | 'previous' | 'seekForward' | 'seekBack'): Promise<MediaStatus> {
    if (!this.device || !this.protocol) return this.fail('当前没有投放任务。');
    try {
      if (command === 'stop') {
        this.userStop = true;
        await this.stopInternal(true);
        this.publish({ active: false, message: '已停止投放，媒体地址已失效。' });
        return this.status;
      }
      if (command === 'next') {
        await this.playNext(true);
        return this.status;
      }
      if (command === 'previous') {
        this.index = Math.max(0, this.index - 1);
        await this.playIndex();
        return this.status;
      }
      if (this.protocol === 'cast' && this.castSession) {
        if (command === 'play' || command === 'pause') {
          const message = await this.castSession.control(command);
          this.publish({ ...this.status, active: true, message });
          return this.status;
        }
        return this.fail('Google Cast 会话没有提供这个跳转指令，没有估算进度。');
      }
      const av = findService(this.device.upnpServices, 'AVTransport');
      if (!av) return this.fail('没有 AVTransport。');
      if (command === 'play') {
        const { playTransport: play } = await import('../dlna/client');
        await play(av);
        this.publish({ ...this.status, active: true, message: '已发送播放。' });
      } else if (command === 'pause') {
        const { pauseTransport } = await import('../dlna/client');
        await pauseTransport(av);
        this.publish({ ...this.status, message: '已发送暂停。' });
      } else {
        return this.fail('快进快退在遥控器页按 DLNA 进度执行。媒体页这里不估算时间。');
      }
      return this.status;
    } catch (error) {
      return this.fail(error instanceof Error ? error.message : '控制失败');
    }
  }

  private async playIndex(): Promise<void> {
    const item = this.queue[this.index];
    const device = this.device;
    if (!item || !device || !this.protocol) return;
    const url = `http://${this.server.info().host}:${this.server.port}/media/${item.id}`;
    this.sawPlaying = false;
    if (this.protocol === 'dlna') {
      const av = findService(device.upnpServices, 'AVTransport');
      if (!av) throw new Error('没有 AVTransport，不能投放。');
      await setAvTransportUri(av, url, item.name, item.mime);
      await playTransport(av);
    } else if (this.castSession) {
      await this.castSession.load(url, item.mime, item.name, item.kind);
    }
    this.publish({
      active: true,
      protocol: this.protocol,
      title: item.name,
      message: `正在通过 ${this.protocol === 'dlna' ? 'DLNA' : 'Google Cast'} 投放。这是媒体文件，不是桌面镜像。${item.warning ? item.warning : ''}`
    });
  }

  private async playNext(manual: boolean): Promise<void> {
    if (this.index + 1 >= this.queue.length) {
      if (manual) this.publish({ ...this.status, message: '已经是列表最后一项。' });
      else this.publish({ ...this.status, active: false, message: '播放列表已经结束。' });
      return;
    }
    this.index += 1;
    await this.playIndex();
  }

  private async poll(): Promise<void> {
    if (this.userStop || !this.device || !this.protocol) return;
    const item = this.queue[this.index];
    try {
      if (this.protocol === 'dlna') {
        const av = findService(this.device.upnpServices, 'AVTransport');
        if (!av) return;
        const transport = await transportInfo(av);
        const position = await positionInfo(av);
        const state = transport.state ?? '';
        if (state === 'PLAYING') this.sawPlaying = true;
        this.publish({
          active: true,
          protocol: 'dlna',
          title: item?.name,
          transport: state || undefined,
          position: position.position,
          duration: position.duration,
          message: state ? `电视返回的播放状态：${state}` : '电视没有返回播放状态'
        });
        const ended = state === 'STOPPED' || state === 'NO_MEDIA_PRESENT';
        if (this.sawPlaying && ended && item?.kind !== 'image') {
          this.sawPlaying = false;
          await this.playNext(false);
        }
        return;
      }
      const status = this.castSession?.status();
      if (!status) return;
      if (status.state === 'PLAYING') this.sawPlaying = true;
      this.publish({
        active: true,
        protocol: 'cast',
        title: status.title || item?.name,
        transport: status.state,
        position: status.position,
        duration: status.duration,
        message: status.state ? `Cast 返回的状态：${status.state}` : 'Cast 还没有返回播放状态'
      });
      if (this.sawPlaying && status.state === 'IDLE' && item?.kind !== 'image') {
        this.sawPlaying = false;
        await this.playNext(false);
      }
    } catch (error) {
      this.publish({ ...this.status, message: error instanceof Error ? error.message : '读取播放状态失败' });
    }
  }

  private async stopInternal(tellDevice: boolean): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (tellDevice && this.protocol === 'dlna' && this.device) {
      const av = findService(this.device.upnpServices, 'AVTransport');
      if (av) await stopTransport(av).catch(() => undefined);
    }
    if (tellDevice && this.castSession) await this.castSession.control('stop').catch(() => undefined);
    this.castSession?.close();
    this.castSession = null;
    this.server.clearMedia();
    this.protocol = null;
  }

  private fail(message: string): MediaStatus {
    this.publish({ active: false, message });
    return this.status;
  }
}
