import type { CommandResult, RemoteEvent, TvDevice } from '../../shared/types';
import { PowerGuard } from '../../shared/safety';
import type { DiscoveryManager } from '../discovery/manager';
import type { KnownStore } from '../store/knownDevices';
import { findService, getMute, getVolume, pauseTransport, playTransport, positionInfo, seekTransport, setMute, setVolume, stopTransport, transportInfo, formatRelTime, parseRelTime } from '../dlna/client';
import type { DlnaLiveCaster } from '../mirror/dlnaLive';
import { adjustSystemVolume } from '../system/volume';
import { AndroidTvRemote } from './androidTv';
import { RokuRemote } from './roku';
import { SamsungRemote } from './samsung';
import { wake } from './wol';

type ProbeResult = 'unknown' | 'works' | 'noop';

export class RemoteManager {
  private samsung: SamsungRemote | null = null;
  private roku: RokuRemote | null = null;
  private android: AndroidTvRemote | null = null;
  private device: TvDevice | null = null;
  private power = new PowerGuard(10_000);
  private lastKey = 0;
  private volumeProbe = new Map<string, ProbeResult>();
  private muteProbe = new Map<string, ProbeResult>();
  private listeners = new Set<(event: RemoteEvent) => void>();
  private liveCaster: DlnaLiveCaster | null = null;

  constructor(
    private discovery: DiscoveryManager,
    private store: KnownStore,
    private log: (line: string) => void
  ) {}

  bindLiveCaster(caster: DlnaLiveCaster): void {
    this.liveCaster = caster;
  }

  private liveDevice(): TvDevice | null {
    if (!this.device) return null;
    return this.discovery.get(this.device.id) ?? this.device;
  }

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
      const volumeWorks = (await this.probeDlnaVolume(device)) === 'works';
      const muteWorks = (await this.probeDlnaMute(device)) === 'works';
      const volumeReason = volumeWorks
        ? undefined
        : 'DLNA SetVolume 不会改变扬声器音量。投屏时可调电脑推流音量。';
      const muteReason = muteWorks ? undefined : 'DLNA 静音探测失败。';
      const message = volumeWorks
        ? '已连接 DLNA 控制。可发送音量、静音和播放指令。'
        : muteWorks
          ? '已连接 DLNA 控制。静音可用；扬声器音量请用实体遥控，或投屏后调推流音量。播放/暂停/停止可用。'
          : '已连接 DLNA 控制。投屏或投放媒体时可用播放/暂停/停止。';
      this.emit({
        state: 'connected',
        deviceId: device.id,
        message,
        volumeWorks,
        volumeReason,
        muteWorks,
        muteReason,
        streamVolume: this.liveCaster?.getStreamVolume()
      });
      return { ok: true, message, volumeWorks, volumeReason, muteWorks, muteReason, streamVolume: this.liveCaster?.getStreamVolume() };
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

  async ensureConnected(id: string): Promise<CommandResult> {
    const current = this.liveDevice();
    if (current && (current.id === id || current.aliases.includes(id))) {
      return { ok: true, message: '遥控已连接' };
    }
    return this.connect(id);
  }

  async command(command: string, extra?: { appId?: string; hdmiPort?: number; appLink?: string }): Promise<CommandResult> {
    const device = this.liveDevice();
    if (!device) return { ok: false, message: '还没有连接电视。请先点“连接遥控器”，或先在首页选中电视。' };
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

  private async probeDlnaVolume(device: TvDevice): Promise<ProbeResult> {
    const cached = this.volumeProbe.get(device.id);
    if (cached && cached !== 'unknown') return cached;
    const rc = findService(device.upnpServices, 'RenderingControl');
    if (!rc) {
      this.volumeProbe.set(device.id, 'noop');
      return 'noop';
    }
    try {
      const before = await getVolume(rc);
      const target = before >= 50 ? Math.max(0, before - 5) : Math.min(100, before + 5);
      await setVolume(rc, target);
      const after = await getVolume(rc);
      const probe: ProbeResult = after === target ? 'works' : 'noop';
      this.volumeProbe.set(device.id, probe);
      if (probe === 'works') await setVolume(rc, before);
      else this.log(`${device.name} 的 DLNA SetVolume 没有改变音量（${before} → ${after}）。`);
      return probe;
    } catch (error) {
      this.log(`探测 DLNA 音量失败：${error instanceof Error ? error.message : String(error)}`);
      this.volumeProbe.set(device.id, 'noop');
      return 'noop';
    }
  }

  private async probeDlnaMute(device: TvDevice): Promise<ProbeResult> {
    const cached = this.muteProbe.get(device.id);
    if (cached && cached !== 'unknown') return cached;
    const rc = findService(device.upnpServices, 'RenderingControl');
    if (!rc) {
      this.muteProbe.set(device.id, 'noop');
      return 'noop';
    }
    try {
      const before = await getMute(rc);
      await setMute(rc, !before);
      const flipped = await getMute(rc);
      const works = flipped === !before;
      if (works) await setMute(rc, before);
      const probe: ProbeResult = works ? 'works' : 'noop';
      this.muteProbe.set(device.id, probe);
      if (!works) this.log(`${device.name} 的 DLNA SetMute 没有改变静音状态。`);
      return probe;
    } catch (error) {
      this.log(`探测 DLNA 静音失败：${error instanceof Error ? error.message : String(error)}`);
      this.muteProbe.set(device.id, 'noop');
      return 'noop';
    }
  }

  private async dlnaCommand(device: TvDevice, command: string): Promise<CommandResult> {
    if (!device.upnpServices.length) {
      return { ok: false, message: '还没有读到这台电视的 DLNA 服务描述，请稍等设备卡片刷新后再连接。' };
    }
    const av = findService(device.upnpServices, 'AVTransport');
    const rc = findService(device.upnpServices, 'RenderingControl');
    if (command === 'volumeUp' || command === 'volumeDown') {
      const delta = command === 'volumeUp' ? 8 : -8;
      // DLNA SetVolume 对本机芒果电视无效；投屏时 Virtual audio desktop 采的是系统播放音量，
      // 直接改 Windows 主音量可立刻反映到电视，无需重启 ffmpeg。
      if (this.liveCaster?.isActive()) {
        try {
          const { before, after } = await adjustSystemVolume(delta);
          this.liveCaster.syncStreamVolumeLabel(after);
          return {
            ok: true,
            message: `投屏音量已从 ${before} 调到 ${after}（电脑系统音量，电视会立刻变响/变轻）。`,
            status: { volume: after },
            streamVolume: after
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.log(`调节系统音量失败，回退到推流增益：${message}`);
          const adjusted = await this.liveCaster.adjustStreamVolume(delta);
          return { ...adjusted, streamVolume: this.liveCaster.getStreamVolume() };
        }
      }
      if (!rc) return { ok: false, message: '没有 RenderingControl，没有改音量。' };
      const probe = await this.probeDlnaVolume(device);
      if (probe === 'noop') {
        try {
          const { before, after } = await adjustSystemVolume(delta);
          return {
            ok: true,
            message: `电视 DLNA 不能改扬声器。已把电脑系统音量从 ${before} 调到 ${after}。请先一键投屏，电视才会跟着变；扬声器总音量仍用实体遥控。`,
            status: { volume: after },
            streamVolume: after
          };
        } catch {
          return {
            ok: false,
            message: '这台电视不能用 DLNA 改扬声器音量。请先一键投屏后再调音量；或用实体遥控。'
          };
        }
      }
      const current = await getVolume(rc);
      const next = Math.max(0, Math.min(100, command === 'volumeUp' ? current + 5 : current - 5));
      await setVolume(rc, next);
      const verified = await getVolume(rc);
      if (verified !== next) {
        this.volumeProbe.set(device.id, 'noop');
        return { ok: false, message: `已发送音量 ${next}，但电视仍回报 ${verified}。` };
      }
      return { ok: true, message: `音量已从 ${current} 调到 ${verified}。`, status: { volume: verified } };
    }
    if (command === 'mute' || command === 'unmute') {
      if (!rc) return { ok: false, message: '没有 RenderingControl，没有改静音。' };
      const probe = await this.probeDlnaMute(device);
      if (probe === 'noop') {
        return { ok: false, message: '这台电视的 DLNA 静音无效。' };
      }
      await setMute(rc, command === 'mute');
      const muted = await getMute(rc);
      if (muted !== (command === 'mute')) {
        this.muteProbe.set(device.id, 'noop');
        return { ok: false, message: '已发送静音指令，但电视回报没有变化。' };
      }
      return { ok: true, message: muted ? '已静音。' : '已取消静音。', status: { muted } };
    }
    if (command === 'play') {
      if (this.liveCaster?.isActive()) return this.liveCaster.resumeOnTv();
      if (!av) return { ok: false, message: '没有 AVTransport，不能发送播放。' };
      await playTransport(av);
      const transport = await transportInfo(av);
      return { ok: true, message: `已发送播放。电视状态：${transport.state || '未报告'}`, status: { transport: transport.state } };
    }
    if (command === 'pause') {
      if (this.liveCaster?.isActive()) return this.liveCaster.pauseOnTv();
      if (!av) return { ok: false, message: '没有 AVTransport，不能发送暂停。' };
      const before = await transportInfo(av);
      if (before.state && /stopped|no_media/i.test(before.state)) {
        return { ok: false, message: `当前没有在播放（${before.state}），暂停无效。请先到「实时投屏」点一键投到电视。` };
      }
      await pauseTransport(av);
      const transport = await transportInfo(av);
      return { ok: true, message: `已发送暂停。电视状态：${transport.state || '未报告'}`, status: { transport: transport.state } };
    }
    if (command === 'stop') {
      if (this.liveCaster?.isActive()) {
        const stopped = await this.liveCaster.stop();
        return { ok: true, message: stopped.message, status: { transport: 'STOPPED' } };
      }
      if (!av) return { ok: false, message: '没有 AVTransport，不能发送停止。' };
      await stopTransport(av);
      const transport = await transportInfo(av);
      return { ok: true, message: `已发送停止。电视状态：${transport.state || '未报告'}`, status: { transport: transport.state } };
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
        try {
          status.volume = await getVolume(rc);
          status.muted = await getMute(rc);
        } catch (error) {
          this.log(`读取音量失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (av) {
        const transport = await transportInfo(av);
        const position = await positionInfo(av);
        status.transport = transport.state;
        status.position = position.position;
        status.duration = position.duration;
      }
      const volumeNote = this.volumeProbe.get(device.id) === 'noop' ? '音量接口不可用。' : '';
      return { ok: true, message: `已读取 DLNA 实际返回的状态。${volumeNote}`, status };
    }
    if (command === 'power' && device.mac) return { ok: true, message: await wake(device.address, device.mac) };
    if (command === 'up' || command === 'down' || command === 'left' || command === 'right' || command === 'ok' || command === 'back' || command === 'home' || command === 'source') {
      return {
        ok: false,
        message: '这台电视只声明了 DLNA 媒体控制，没有系统方向键/主页/信号源接口。不能用媒体协议假装成完整遥控器。'
      };
    }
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
