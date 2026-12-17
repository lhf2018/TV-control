import { XMLParser } from 'fast-xml-parser';
import { isPrivateAddress } from '../../shared/net';
import type { CommandResult, RemoteStatus, TvDevice } from '../../shared/types';

function originOf(device: TvDevice): string | null {
  if (!device.location) return null;
  try {
    const url = new URL(device.location);
    if (!isPrivateAddress(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function request(url: string, method: 'GET' | 'POST'): Promise<{ ok: boolean; status: number; text: string }> {
  const response = await fetch(url, { method, signal: AbortSignal.timeout(5000) });
  const text = await response.text();
  return { ok: response.ok, status: response.status, text: text.slice(0, 2000) };
}

export class RokuRemote {
  private base: string;

  constructor(device: TvDevice) {
    const origin = originOf(device);
    if (!origin) throw new Error('没有发现 Roku 的控制地址，不会猜测 8060 端口。');
    this.base = origin;
  }

  private async key(name: string): Promise<void> {
    if (!/^[A-Za-z0-9]+$/.test(name)) throw new Error('按键名称无效');
    const result = await request(`${this.base}/keypress/${name}`, 'POST');
    if (!result.ok) throw new Error(`电视拒绝了 ${name}（HTTP ${result.status}）`);
  }

  private async deviceInfo(): Promise<Record<string, string>> {
    const result = await request(`${this.base}/query/device-info`, 'GET');
    if (!result.ok) throw new Error(`没有读到 Roku 状态（HTTP ${result.status}）`);
    const parser = new XMLParser({ removeNSPrefix: true });
    const parsed = parser.parse(result.text) as { 'device-info'?: Record<string, string | number> };
    const info = parsed['device-info'] ?? {};
    return Object.fromEntries(Object.entries(info).map(([key, value]) => [key, String(value)]));
  }

  async command(command: string, hdmiPort?: number): Promise<CommandResult> {
    const keys: Record<string, string> = {
      volumeUp: 'VolumeUp',
      volumeDown: 'VolumeDown',
      mute: 'VolumeMute',
      up: 'Up',
      down: 'Down',
      left: 'Left',
      right: 'Right',
      ok: 'Select',
      back: 'Back',
      home: 'Home',
      play: 'Play',
      pause: 'Play',
      rewind: 'Rev',
      fastForward: 'Fwd'
    };
    if (command === 'power') {
      const info = await this.deviceInfo();
      const mode = info['power-mode'];
      if (mode === 'PowerOn') await this.key('PowerOff');
      else if (mode === 'PowerOff' || mode === 'DisplayOff') await this.key('PowerOn');
      else return { ok: false, message: mode ? `电视返回了未识别的电源状态“${mode}”，没有发送电源键。` : '没有读到电源状态，没有发送电源键。' };
      return { ok: true, message: `已根据电源状态 ${mode} 发送一次电源指令。`, status: { power: mode } };
    }
    if (command === 'hdmi') {
      if (hdmiPort !== 1 && hdmiPort !== 2 && hdmiPort !== 3) return { ok: false, message: '只接受 HDMI 1 到 3。' };
      await this.key(`InputHDMI${hdmiPort}`);
      return { ok: true, message: `已发送 InputHDMI${hdmiPort}。电视是否切换，要看它有没有这个插口。` };
    }
    const key = keys[command];
    if (!key) return { ok: false, message: 'Roku 外部控制没有这个指令。' };
    await this.key(key);
    if (command === 'play' || command === 'pause') return { ok: true, message: '已发送 Roku Play 键。它是播放/暂停切换，不是两个独立指令。' };
    if (command === 'mute') return { ok: true, message: '已发送静音切换键。' };
    return { ok: true, message: `已发送 ${key}。` };
  }

  async status(): Promise<RemoteStatus> {
    const info = await this.deviceInfo();
    const player = await request(`${this.base}/query/media-player`, 'GET');
    let transport: string | undefined;
    let position: string | undefined;
    let duration: string | undefined;
    if (player.ok) {
      const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false });
      const parsed = parser.parse(player.text) as { player?: { '@_state'?: string; position?: string; duration?: string } };
      transport = parsed.player?.['@_state'];
      position = parsed.player?.position ? String(parsed.player.position) : undefined;
      duration = parsed.player?.duration ? String(parsed.player.duration) : undefined;
    }
    return {
      power: info['power-mode'],
      app: info['user-device-name'],
      transport,
      position,
      duration
    };
  }
}
