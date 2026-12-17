import WebSocket from 'ws';
import type { CommandResult, TvDevice } from '../../shared/types';

const KEYS: Record<string, string> = {
  power: 'KEY_POWER',
  volumeUp: 'KEY_VOLUP',
  volumeDown: 'KEY_VOLDOWN',
  mute: 'KEY_MUTE',
  up: 'KEY_UP',
  down: 'KEY_DOWN',
  left: 'KEY_LEFT',
  right: 'KEY_RIGHT',
  ok: 'KEY_ENTER',
  back: 'KEY_RETURN',
  home: 'KEY_HOME',
  play: 'KEY_PLAY',
  pause: 'KEY_PAUSE',
  rewind: 'KEY_REWIND',
  fastForward: 'KEY_FF',
  source: 'KEY_SOURCE'
};

export class SamsungRemote {
  private socket: WebSocket | null = null;
  private token: string | undefined;
  private wait: { resolve: (token?: string) => void; reject: (error: Error) => void } | null = null;

  constructor(
    private device: TvDevice,
    private onState: (state: string, message: string, token?: string) => void
  ) {}

  async connect(token?: string): Promise<void> {
    this.token = token;
    try {
      await this.open(8001, false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/ECONNREFUSED|ENOTFOUND/i.test(message)) {
        await this.open(8002, true);
        return;
      }
      throw error;
    }
  }

  private open(port: number, tls: boolean): Promise<void> {
    const name = Buffer.from('电视投屏').toString('base64');
    const token = this.token ? `&token=${encodeURIComponent(this.token)}` : '';
    const url = `${tls ? 'wss' : 'ws'}://${this.device.address}:${port}/api/v2/channels/samsung.remote.control?name=${encodeURIComponent(name)}${token}`;
    this.onState('connecting', tls ? '正在连接三星电视的加密遥控通道' : '正在连接三星电视的遥控通道');
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, {
        rejectUnauthorized: false,
        handshakeTimeout: 8000
      });
      this.socket = socket;
      let timer = setTimeout(() => {
        socket.close();
        reject(new Error('连接三星电视超时'));
      }, 8000);
      socket.once('open', () => {
        clearTimeout(timer);
        this.onState('waiting-approval', '如果电视弹出确认，请选择允许。');
        timer = setTimeout(() => {
          socket.close();
          reject(new Error('等待电视上的允许超时'));
        }, 60_000);
      });
      socket.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      socket.on('message', (data) => {
        let message: { event?: string; data?: { token?: string } };
        try {
          message = JSON.parse(data.toString()) as typeof message;
        } catch {
          return;
        }
        if (message.event === 'ms.channel.connect') {
          clearTimeout(timer);
          const nextToken = message.data?.token;
          if (nextToken) this.token = nextToken;
          this.onState('connected', '电视已允许连接', nextToken);
          resolve();
        } else if (message.event === 'ms.channel.unauthorized' || message.event === 'ms.channel.timeOut') {
          this.onState('waiting-approval', '请在电视上选择允许。程序不会跳过这个确认。');
        }
      });
      socket.once('close', () => {
        clearTimeout(timer);
        if (this.socket === socket) this.socket = null;
      });
    });
  }

  async command(command: string): Promise<CommandResult> {
    const key = KEYS[command];
    if (!key) return { ok: false, message: '三星遥控没有这个指令。' };
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return { ok: false, message: '三星遥控还没有连上。' };
    }
    this.socket.send(JSON.stringify({
      method: 'ms.remote.control',
      params: { Cmd: 'Click', DataOfCmd: key, Option: 'false', TypeOfRemote: 'SendRemoteKey' }
    }));
    const note = command === 'mute'
      ? '已发送静音切换键。这个协议没有单独的取消静音。'
      : command === 'source'
        ? '已发送信号源键。不能指定 HDMI 端口，也没有读取切换结果。'
        : command === 'power'
          ? '已发送电源键。10 秒内不会再次发送。'
          : `已发送 ${key}。`;
    return { ok: true, message: note };
  }

  async apps(): Promise<Array<{ id: string; name: string }>> {
    const response = await fetch(`http://${this.device.address}:8001/api/v2/applications`, { signal: AbortSignal.timeout(5000) });
    const text = await response.text();
    if (!response.ok) throw new Error(`读取应用列表失败（HTTP ${response.status}）`);
    const parsed = JSON.parse(text) as { data?: Array<{ appId?: string; name?: string }> };
    return (parsed.data ?? [])
      .filter((item) => item.appId && item.name)
      .map((item) => ({ id: String(item.appId), name: String(item.name) }));
  }

  async launch(appId: string): Promise<CommandResult> {
    if (!/^[A-Za-z0-9.]+$/.test(appId)) return { ok: false, message: '应用编号格式不正确，没有发送。' };
    const response = await fetch(`http://${this.device.address}:8001/api/v2/applications/${appId}`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return { ok: false, message: `电视没有打开这个应用（HTTP ${response.status}）。` };
    return { ok: true, message: '已请求电视打开该应用。' };
  }

  async status(): Promise<CommandResult> {
    try {
      const response = await fetch(`http://${this.device.address}:8001/api/v2/`, { signal: AbortSignal.timeout(4000) });
      if (!response.ok) return { ok: false, message: `没有读到三星电视状态（HTTP ${response.status}）。` };
      const text = (await response.text()).slice(0, 300);
      return { ok: true, message: '已读取设备信息。音量和播放进度这个接口没有提供，显示为未报告。', status: { app: text.includes('name') ? undefined : undefined } };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '读取状态失败' };
    }
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }
}
