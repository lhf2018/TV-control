import type { CommandResult, RemoteEvent, TvDevice } from '../../shared/types';
import { PowerGuard } from '../../shared/safety';
import type { DiscoveryManager } from '../discovery/manager';
import type { KnownStore } from '../store/knownDevices';
import { findService, getMute, getVolume, pauseTransport, playTransport, positionInfo, seekTransport, setMute, setVolume, stopTransport, transportInfo, formatRelTime, parseRelTime } from '../dlna/client';
import { AndroidTvRemote } from './androidTv';
import { RokuRemote } from './roku';
import { SamsungRemote } from './samsung';
import { wake } from './wol';

export class RemoteManager {
  private samsung: SamsungRemote | null = null;
  private roku: RokuRemote | null = null;
  private android: AndroidTvRemote | null = null;
  private device: TvDevice | null = null;
  private power = new PowerGuard(10_000);
  private lastKey = 0;
  private listeners = new Set<(event: RemoteEvent) => void>();

  constructor(
    private discovery: DiscoveryManager,
    private store: KnownStore,
    private log: (line: string) => void
  ) {}

  onEvent(listener: (event: RemoteEvent) => void): void {
    this.listeners.add(listener);
  }

  private emit(event: RemoteEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  async connect(id: string): Promise<CommandResult> {
    const device = this.discovery.get(id);
    if (!device) return { ok: false, message: '没有这台已发现的设备。' };
    if (!device.capabilities.remote) return { ok: false, message: device.capabilities.remoteReason };
    await this.disconnect();
    this.device = device;
    this.emit({ state: 'connecting', deviceId: device.id, message: '正在连接遥控器' });
    try {
      if (device.capabilities.remoteProtocol === 'samsung') {
        const remote = new SamsungRemote(device, (state, message, token) => {
          if (token) this.store.remember(device, { samsungToken: token, authorized: true });
          this.emit({ state: state as RemoteEvent['state'], deviceId: device.id, message });
        });
        this.samsung = remote;
        const secrets = this.store.secrets(device);
        await remote.connect(secrets.samsungToken);
        const apps = await remote.apps().catch(() => []);
        this.emit({ state: 'connected', deviceId: device.id, message: '三星遥控已连接', apps });
        return { ok: true, message: '三星遥控已连接', apps };
      }
      if (device.capabilities.remoteProtocol === 'roku') {
        this.roku = new RokuRemote(device);
        const status = await this.roku.status();
        this.store.remember(device, { authorized: true });
        this.emit({ state: 'connected', deviceId: device.id, message: 'Roku 外部控制已连接', status });
        return { ok: true, message: 'Roku 外部控制已连接' };
      }
      if (device.capabilities.remoteProtocol === 'androidtv') {
        const remote = new AndroidTvRemote(device, (state, message, cert) => {
          if (cert) this.store.remember(device, { androidCert: cert, authorized: true });
          if (state === 'error') this.store.clearSecret(device, 'androidCert');
          this.emit({ state: state as RemoteEvent['state'], deviceId: device.id, message });
        });
        this.android = remote;
        await remote.connect(this.store.secrets(device).androidCert);
        this.store.remember(device, { authorized: true });
        return { ok: true, message: 'Android TV 遥控已连接' };
      }
      this.emit({ state: 'connected', deviceId: device.id, message: '已选择 DLNA 控制。音量和播放会直接发给电视声明的服务。' });
      return { ok: true, message: '已连接 DLNA 控制' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`遥控连接失败：${message}`);
      this.emit({ state: 'error', deviceId: device.id, message });
      return { ok: false, message };
    }
  }

  submitPin(pin: string): CommandResult {
    if (!this.android) return { ok: false, message: '当前没有等待配对码的 Android TV。' };
    return this.android.submitPin(pin);
  }

  async command(command: string, extra?: { appId?: string; hdmiPort?: number; appLink?: string }): Promise<CommandResult> {
    const device = this.device;
    if (!device) return { ok: false, message: '还没有连接电视。' };
    const now = Date.now();
    if (command !== 'power' && now - this.lastKey < 80) return { ok: false, message: '按键发送太密，已忽略这一次。' };
    if (command !== 'power') this.lastKey = now;
    if (command === 'power') {
      const gate = this.power.tryAcquire(now);
      if (!gate.ok) return { ok: false, message: `电源指令需要间隔 10 秒，还需等待 ${Math.ceil(gate.waitMs / 1000)} 秒。` };
    }
    try {
      if (command === 'power' && device.mac && (!this.samsung && !this.roku && !this.android)) {
        const message = await wake(device.address, device.mac);
        return { ok: true, message };
      }
      if (this.samsung) {
        if (command === 'launch' && extra?.appId) return this.samsung.launch(extra.appId);
        if (command === 'status') return this.samsung.status();
        if (command === 'power' && this.samsung) {
          const result = await this.samsung.command('power');
          if (!result.ok && device.mac) {
            const woken = await wake(device.address, device.mac);
            return { ok: true, message: `${result.message} 随后${woken}` };
          }
          return result;
        }
        return this.samsung.command(command);
      }
      if (this.roku) {
        if (command === 'status') return { ok: true, message: '已读取 Roku 状态', status: await this.roku.status() };
        if (command === 'hdmi1' || command === 'hdmi2' || command === 'hdmi3') {
          return this.roku.command('hdmi', Number(command.slice(-1)));
        }
        return this.roku.command(command, extra?.hdmiPort);
      }
      if (this.android) {
        if (command === 'status') return { ok: true, message: '以下是遥控库已经回报的状态', status: this.android.currentStatus() };
        return this.android.command(command, extra?.appLink);
      }
      return await this.dlnaCommand(device, command);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '遥控指令失败' };
    }
  }

  private async dlnaCommand(device: TvDevice, command: string): Promise<CommandResult> {
    const av = findService(device.upnpServices, 'AVTransport');
    const rc = findService(device.upnpServices, 'RenderingControl');
    if (command === 'volumeUp' || command === 'volumeDown') {
      if (!rc) return { ok: false, message: '没有 RenderingControl，没有改音量。' };
      const current = await getVolume(rc);
      const next = command === 'volumeUp' ? current + 5 : current - 5;
      await setVolume(rc, next);
      return { ok: true, message: `音量已从 ${current} 调到 ${Math.max(0, Math.min(100, next))}。`, status: { volume: Math.max(0, Math.min(100, next)) } };
    }
    if (command === 'mute' || command === 'unmute') {
      if (!rc) return { ok: false, message: '没有 RenderingControl，没有改静音。' };
      await setMute(rc, command === 'mute');
      return { ok: true, message: command === 'mute' ? '已静音。' : '已取消静音。', status: { muted: command === 'mute' } };
    }
    if (command === 'play' && av) {
      await playTransport(av);
      return { ok: true, message: '已发送播放。' };
    }
    if (command === 'pause' && av) {
      await pauseTransport(av);
      return { ok: true, message: '已发送暂停。' };
    }
    if (command === 'stop' && av) {
      await stopTransport(av);
      return { ok: true, message: '已发送停止。' };
    }
    if ((command === 'fastForward' || command === 'rewind') && av) {
      const position = await positionInfo(av);
      const seconds = parseRelTime(position.position);
      if (seconds === null) return { ok: false, message: '电视没有返回播放进度，没有快进或快退。' };
      const target = formatRelTime(seconds + (command === 'fastForward' ? 30 : -30));
      await seekTransport(av, target);
      return { ok: true, message: `已从 ${position.position} 跳到 ${target}。` };
    }
    if (command === 'status') {
      const status: CommandResult['status'] = {};
      if (rc) {
        status.volume = await getVolume(rc);
        status.muted = await getMute(rc);
      }
      if (av) {
        const transport = await transportInfo(av);
        const position = await positionInfo(av);
        status.transport = transport.state;
        status.position = position.position;
        status.duration = position.duration;
      }
      return { ok: true, message: '已读取 DLNA 实际返回的状态。', status };
    }
    if (command === 'power' && device.mac) return { ok: true, message: await wake(device.address, device.mac) };
    return { ok: false, message: '这个 DLNA 设备不支持该指令。' };
  }

  async disconnect(): Promise<void> {
    this.samsung?.close();
    this.android?.close();
    this.samsung = null;
    this.roku = null;
    this.android = null;
    const id = this.device?.id;
    this.device = null;
    this.emit({ state: 'disconnected', deviceId: id, message: '遥控已断开' });
  }
}
