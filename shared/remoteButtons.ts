import type { TvDevice } from './types';

export type RemoteButtonId =
  | 'power'
  | 'volumeUp'
  | 'volumeDown'
  | 'mute'
  | 'unmute'
  | 'hdmi1'
  | 'hdmi2'
  | 'hdmi3'
  | 'source'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'ok'
  | 'back'
  | 'home'
  | 'play'
  | 'pause'
  | 'rewind'
  | 'fastForward'
  | 'apps';

export interface ButtonState {
  enabled: boolean;
  reason: string;
}

const LABELS: Record<RemoteButtonId, string> = {
  power: '电源',
  volumeUp: '音量加',
  volumeDown: '音量减',
  mute: '静音',
  unmute: '取消静音',
  hdmi1: 'HDMI 1',
  hdmi2: 'HDMI 2',
  hdmi3: 'HDMI 3',
  source: '信号源',
  up: '上',
  down: '下',
  left: '左',
  right: '右',
  ok: '确认',
  back: '返回',
  home: '主页',
  play: '播放',
  pause: '暂停',
  rewind: '快退',
  fastForward: '快进',
  apps: '打开应用'
};

export function remoteButtonLabel(id: RemoteButtonId): string {
  return LABELS[id];
}

export function remoteButtonState(
  device: TvDevice | null,
  id: RemoteButtonId,
  connected: boolean,
  limits?: {
    volumeWorks?: boolean;
    volumeReason?: string;
    muteWorks?: boolean;
    muteReason?: string;
    streamVolumeEnabled?: boolean;
  }
): ButtonState {
  if (!device) return { enabled: false, reason: '还没有选择电视。' };
  const caps = device.capabilities;
  if (!device.online && id !== 'power') {
    return { enabled: false, reason: '这台电视当前不在线。离线时只保留有依据的电源操作。' };
  }
  if (id === 'power') {
    return caps.power ? { enabled: true, reason: caps.powerReason } : { enabled: false, reason: caps.powerReason };
  }
  if (id === 'volumeUp' || id === 'volumeDown') {
    if (limits?.streamVolumeEnabled) return { enabled: true, reason: '调节电脑推流音量。' };
    if (!caps.volume) return { enabled: false, reason: caps.volumeReason };
    if (limits?.volumeWorks === false) {
      return { enabled: false, reason: limits.volumeReason || '探测后确认这台电视的 DLNA 音量不会改扬声器。投屏后可调推流音量。' };
    }
    return { enabled: true, reason: '' };
  }
  if (id === 'mute') {
    if (!caps.volume) return { enabled: false, reason: caps.volumeReason };
    if (limits?.muteWorks === false) {
      return { enabled: false, reason: limits.muteReason || '探测后确认这台电视的 DLNA 静音无效。' };
    }
    return { enabled: true, reason: '' };
  }
  if (id === 'unmute') {
    if (!caps.volume) return { enabled: false, reason: caps.volumeReason };
    if (limits?.muteWorks === false) {
      return { enabled: false, reason: limits.muteReason || '探测后确认这台电视的 DLNA 静音无效。' };
    }
    if (caps.muteMode === 'toggle') {
      return { enabled: false, reason: '这个协议只有静音切换键，没有单独的取消静音指令。请使用静音键再按一次。' };
    }
    return { enabled: true, reason: '' };
  }
  if (id === 'hdmi1' || id === 'hdmi2' || id === 'hdmi3') {
    return caps.hdmi ? { enabled: true, reason: caps.hdmiReason } : { enabled: false, reason: caps.hdmiReason };
  }
  if (id === 'source') {
    return caps.source ? { enabled: true, reason: caps.sourceReason } : { enabled: false, reason: caps.sourceReason };
  }
  if (id === 'up' || id === 'down' || id === 'left' || id === 'right' || id === 'ok' || id === 'back' || id === 'home') {
    return caps.navigation ? { enabled: true, reason: '' } : { enabled: false, reason: caps.navigationReason };
  }
  if (id === 'play' || id === 'pause' || id === 'rewind' || id === 'fastForward') {
    return caps.playback ? { enabled: true, reason: caps.playbackReason } : { enabled: false, reason: caps.playbackReason };
  }
  if (id === 'apps') {
    return caps.apps ? { enabled: true, reason: caps.appsReason } : { enabled: false, reason: caps.appsReason };
  }
  if (!connected && caps.remote && caps.remoteProtocol !== 'dlna') {
    return { enabled: false, reason: '需要先连接遥控器，并在电视上确认配对。' };
  }
  return { enabled: false, reason: '当前设备没有这项能力。' };
}

export const REMOTE_BUTTONS = Object.keys(LABELS) as RemoteButtonId[];
