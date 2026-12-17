import { createRequire } from 'node:module';
import type { CommandResult, RemoteStatus, TvDevice } from '../../shared/types';

const require = createRequire(__filename);

type AndroidModule = {
  AndroidRemote?: new (host: string, options: Record<string, unknown>) => AndroidClient;
  RemoteKeyCode?: Record<string, number | string>;
  RemoteDirection?: { SHORT?: number | string; START_LONG?: number | string };
};

type AndroidClient = {
  on: (event: string, cb: (...args: unknown[]) => void) => void;
  start: () => void;
  sendCode?: (code: string) => void;
  sendKey?: (key: number | string, direction: number | string) => void;
  sendAppLink?: (link: string) => void;
  getCertificate?: () => { key?: string; cert?: string };
  stop?: () => void;
};

const KEYS: Record<string, string> = {
  power: 'KEYCODE_POWER',
  volumeUp: 'KEYCODE_VOLUME_UP',
  volumeDown: 'KEYCODE_VOLUME_DOWN',
  mute: 'KEYCODE_VOLUME_MUTE',
  up: 'KEYCODE_DPAD_UP',
  down: 'KEYCODE_DPAD_DOWN',
  left: 'KEYCODE_DPAD_LEFT',
  right: 'KEYCODE_DPAD_RIGHT',
  ok: 'KEYCODE_DPAD_CENTER',
  back: 'KEYCODE_BACK',
  home: 'KEYCODE_HOME',
  play: 'KEYCODE_MEDIA_PLAY',
  pause: 'KEYCODE_MEDIA_PAUSE',
  rewind: 'KEYCODE_MEDIA_REWIND',
  fastForward: 'KEYCODE_MEDIA_FAST_FORWARD',
  source: 'KEYCODE_TV_INPUT'
};

export class AndroidTvRemote {
  private client: AndroidClient | null = null;
  private status: RemoteStatus = {};
  private ready = false;

  constructor(
    private device: TvDevice,
    private onState: (state: string, message: string, cert?: { key: string; cert: string }) => void
  ) {}

  async connect(cert?: { key: string; cert: string }): Promise<void> {
    if (this.device.androidTv?.port !== 6466) {
      throw new Error('Android TV 遥控端口不是已确认的 6466，没有发起连接。');
    }
    let mod: AndroidModule;
    try {
      mod = require('androidtv-remote') as AndroidModule;
    } catch (error) {
      throw new Error(`Android TV 遥控库没有安装：${error instanceof Error ? error.message : String(error)}`);
    }
    if (!mod.AndroidRemote || !mod.RemoteKeyCode || !mod.RemoteDirection) {
      throw new Error('Android TV 遥控库的接口和预期不一致，没有连接电视。');
    }
    await new Promise<void>((resolve, reject) => {
      const options: Record<string, unknown> = {
        pairing_port: 6467,
        remote_port: 6466,
        service_name: '电视投屏',
        cert
      };
      const client = new mod.AndroidRemote!(this.device.address, options);
      this.client = client;
      const timer = setTimeout(() => reject(new Error('等待电视配对超时')), 60_000);
      client.on('secret', () => {
        this.onState('waiting-pin', '请输入电视上显示的配对码。没有配对码就不会发送控制指令。');
      });
      client.on('ready', () => {
        clearTimeout(timer);
        this.ready = true;
        const saved = client.getCertificate?.();
        const pairedCert = saved?.key && saved.cert ? { key: saved.key, cert: saved.cert } : undefined;
        this.onState('connected', 'Android TV 已完成配对', pairedCert);
        resolve();
      });
      client.on('unpaired', () => {
        this.onState('error', '电视不再承认已保存的配对。请在设备管理里忘记它，然后重新输入配对码。');
      });
      client.on('error', (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
      client.on('volume', (volume: unknown) => {
        const data = volume as { level?: number; maximum?: number; muted?: boolean };
        if (typeof data?.level === 'number' && typeof data.maximum === 'number' && data.maximum > 0) {
          this.status.volume = Math.round((data.level / data.maximum) * 100);
        }
        if (typeof data?.muted === 'boolean') this.status.muted = data.muted;
      });
      client.on('current_app', (app: unknown) => {
        if (typeof app === 'string') this.status.app = app;
      });
      client.on('powered', (powered: unknown) => {
        if (typeof powered === 'boolean') this.status.power = powered ? 'PowerOn' : 'PowerOff';
      });
      try {
        client.start();
      } catch (error) {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  submitPin(pin: string): CommandResult {
    if (!/^\d{4,8}$/.test(pin)) return { ok: false, message: '配对码格式不正确。' };
    if (!this.client?.sendCode) return { ok: false, message: '遥控库不支持提交配对码。' };
    this.client.sendCode(pin);
    return { ok: true, message: '已把配对码发给电视。' };
  }

  command(command: string, appLink?: string): CommandResult {
    if (!this.ready || !this.client?.sendKey) return { ok: false, message: 'Android TV 还没有完成配对。' };
    const mod = require('androidtv-remote') as AndroidModule;
    if (command === 'launch' && appLink) {
      if (!/^https:\/\//.test(appLink)) return { ok: false, message: '只接受 https 应用链接。' };
      if (!this.client.sendAppLink) return { ok: false, message: '这个遥控库没有应用链接接口，没有发送。' };
      this.client.sendAppLink(appLink);
      return { ok: true, message: '已发送应用链接。电视不支持时不会有额外回执。' };
    }
    const keyName = KEYS[command];
    const key = keyName ? mod.RemoteKeyCode?.[keyName] : undefined;
    const direction = mod.RemoteDirection?.SHORT;
    if (key === undefined || direction === undefined) return { ok: false, message: '遥控库里没有这个按键，没有发送。' };
    this.client.sendKey(key, direction);
    return {
      ok: true,
      message: command === 'source' ? '已发送电视输入键。无法确认是否切到了 HDMI。' : `已发送 ${keyName}。`,
      status: this.status
    };
  }

  currentStatus(): RemoteStatus {
    return { ...this.status };
  }

  close(): void {
    try {
      this.client?.stop?.();
    } catch {
      // 配对阶段还没有遥控连接，停止时可能没有可关闭的对象。
    }
    this.client = null;
    this.ready = false;
  }
}
