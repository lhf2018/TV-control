import { createRequire } from 'node:module';
import { isPrivateAddress } from '../../shared/net';
import type { MediaKind } from '../../shared/types';

const require = createRequire(__filename);

interface CastPlayer {
  load: (media: unknown, options: { autoplay: boolean }, cb: (error: Error | null, status: CastStatus | null) => void) => void;
  play?: (cb: (error: Error | null) => void) => void;
  pause?: (cb: (error: Error | null) => void) => void;
  stop?: (cb: (error: Error | null) => void) => void;
  seek?: (seconds: number, cb: (error: Error | null) => void) => void;
  on?: (event: string, cb: (status: CastStatus) => void) => void;
}

interface CastStatus {
  playerState?: string;
  currentTime?: number;
  media?: { duration?: number; metadata?: { title?: string } };
}

interface CastClient {
  connect: (options: { host: string; port: number }, cb: () => void) => void;
  launch: (app: unknown, cb: (error: Error | null, player: CastPlayer) => void) => void;
  close: () => void;
  on: (event: string, cb: (error: Error) => void) => void;
  setVolume?: (volume: { level: number }, cb: (error: Error | null) => void) => void;
}

function metadataType(kind: MediaKind): number {
  if (kind === 'image') return 4;
  if (kind === 'audio') return 3;
  return 1;
}

export class GoogleCastSession {
  private client: CastClient | null = null;
  private player: CastPlayer | null = null;
  private lastStatus: CastStatus | null = null;

  constructor(private host: string, private port: number) {}

  async connect(): Promise<void> {
    if (!isPrivateAddress(this.host)) throw new Error('Cast 设备不在局域网内，已拒绝');
    let lib: { Client?: new () => CastClient; DefaultMediaReceiver?: unknown };
    try {
      lib = require('castv2-client') as typeof lib;
    } catch (error) {
      throw new Error(`Google Cast 库没有安装：${error instanceof Error ? error.message : String(error)}`);
    }
    if (!lib.Client || !lib.DefaultMediaReceiver) throw new Error('Google Cast 库接口不完整，没有连接。');
    const client = new lib.Client();
    this.client = client;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接 Google Cast 超时')), 8000);
      client.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      client.connect({ host: this.host, port: this.port }, () => {
        client.launch(lib.DefaultMediaReceiver, (error, player) => {
          clearTimeout(timer);
          if (error) {
            reject(error);
            return;
          }
          this.player = player;
          player.on?.('status', (status) => {
            this.lastStatus = status;
          });
          resolve();
        });
      });
    });
  }

  load(url: string, mime: string, title: string, kind: MediaKind): Promise<void> {
    const player = this.player;
    if (!player) return Promise.reject(new Error('Cast 接收器还没有就绪'));
    return new Promise((resolve, reject) => {
      player.load({
        contentId: url,
        contentType: mime,
        streamType: 'BUFFERED',
        metadata: { type: metadataType(kind), metadataType: metadataType(kind), title }
      }, { autoplay: true }, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  control(action: 'play' | 'pause' | 'stop'): Promise<string> {
    const player = this.player;
    const method = action === 'play' ? player?.play : action === 'pause' ? player?.pause : player?.stop;
    if (!player || !method) return Promise.reject(new Error('当前 Cast 会话不支持这个操作'));
    return new Promise((resolve, reject) => {
      method.call(player, (error) => {
        if (error) reject(error);
        else resolve(`已向 Google Cast 发送${action === 'play' ? '播放' : action === 'pause' ? '暂停' : '停止'}`);
      });
    });
  }

  status(): { state?: string; position?: string; duration?: string; title?: string } {
    const state = this.lastStatus?.playerState;
    const position = typeof this.lastStatus?.currentTime === 'number' ? `${Math.floor(this.lastStatus.currentTime)} 秒` : undefined;
    const duration = typeof this.lastStatus?.media?.duration === 'number' ? `${Math.floor(this.lastStatus.media.duration)} 秒` : undefined;
    return { state, position, duration, title: this.lastStatus?.media?.metadata?.title };
  }

  close(): void {
    this.client?.close();
    this.client = null;
    this.player = null;
  }
}
