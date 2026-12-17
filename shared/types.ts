import type { QualityMode } from './constants';

export type PageId = 'home' | 'devices' | 'mirror' | 'media' | 'remote' | 'settings';

export interface UpnpService {
  serviceType: string;
  serviceId?: string;
  controlURL: string;
  scpdURL?: string;
}

export interface DeviceCapabilities {
  screenMirrorNative: boolean;
  screenMirrorNativeReason: string;
  browserReceiver: boolean;
  browserReceiverReason: string;
  dlnaMedia: boolean;
  dlnaMediaReason: string;
  dlnaLiveDesktop: boolean;
  dlnaLiveDesktopReason: string;
  googleCastMedia: boolean;
  googleCastReason: string;
  dial: boolean;
  airplay: boolean;
  airplayReason: string;
  remote: boolean;
  remoteProtocol?: 'samsung' | 'androidtv' | 'roku' | 'dlna';
  remoteReason: string;
  volume: boolean;
  volumeReason: string;
  muteMode: 'set' | 'toggle' | 'none';
  power: boolean;
  powerReason: string;
  hdmi: boolean;
  hdmiReason: string;
  source: boolean;
  sourceReason: string;
  navigation: boolean;
  navigationReason: string;
  playback: boolean;
  playbackReason: string;
  apps: boolean;
  appsReason: string;
  status: boolean;
  statusReason: string;
}

export interface TvDevice {
  id: string;
  aliases: string[];
  name: string;
  brand: string;
  model: string;
  address: string;
  location?: string;
  sources: Array<'ssdp' | 'mdns'>;
  discoveryDetail: string;
  capabilities: DeviceCapabilities;
  upnpServices: UpnpService[];
  dialApplicationUrl?: string;
  cast?: { port: number };
  androidTv?: { port: number };
  mac?: string;
  lastSeen: number;
  online: boolean;
  remembered: boolean;
  authorized: boolean;
}

export interface CaptureSource {
  id: string;
  name: string;
  type: 'screen' | 'window';
  displayId: string | null;
  thumbnail: string;
  appIcon: string | null;
  pixelWidth: number | null;
  pixelHeight: number | null;
  refreshRate: number | null;
}

export interface DisplayInfo {
  id: string;
  width: number;
  height: number;
  scaleFactor: number;
  refreshRate: number | null;
  internal: boolean;
  bounds: { x: number; y: number; width: number; height: number };
}

export interface SystemCapabilities {
  os: string;
  arch: string;
  cpu: string;
  memoryGB: number;
  versions: { app: string; electron: string; chrome: string; node: string };
  gpus: Array<{ name: string; driver?: string }>;
  displays: DisplayInfo[];
  lanInterfaces: Array<{ name: string; address: string; cidr?: string; mac?: string }>;
  preferredLan: { name: string; address: string } | null;
  ffmpeg: { installed: boolean; path?: string; encoders: string[]; detail: string };
  hardwareEncode: {
    nvencPresent: boolean | null;
    nvencDetail: string;
    qsvLikely: boolean;
    amfLikely: boolean;
    note: string;
  };
  miracast: { supported: boolean | null; detail: string };
  gpuFeatures: Record<string, string>;
}

export type MediaKind = 'video' | 'audio' | 'image';

export interface MediaItem {
  id: string;
  name: string;
  path: string;
  kind: MediaKind;
  mime: string;
  warning?: string;
}

export interface MediaStatus {
  active: boolean;
  transport?: string;
  position?: string;
  duration?: string;
  title?: string;
  message: string;
  protocol?: 'dlna' | 'cast';
}

export interface RemoteStatus {
  volume?: number;
  muted?: boolean;
  power?: string;
  transport?: string;
  app?: string;
  position?: string;
  duration?: string;
}

export interface RemoteEvent {
  state: 'idle' | 'connecting' | 'waiting-approval' | 'waiting-pin' | 'connected' | 'disconnected' | 'error' | 'status';
  deviceId?: string;
  message?: string;
  status?: RemoteStatus;
  apps?: Array<{ id: string; name: string }>;
  volumeWorks?: boolean;
  volumeReason?: string;
  muteWorks?: boolean;
  muteReason?: string;
  streamVolume?: number;
}

export interface MetricNumbers {
  framesEncoded: number | null;
  framesDecoded: number | null;
  bytesSent: number | null;
  bytesReceived: number | null;
  rttSeconds: number | null;
  packetsLost: number | null;
  fractionLost: number | null;
  actualFps: number | null;
  actualBitrate: number | null;
  audioBitrate: number | null;
  frameWidth: number | null;
  frameHeight: number | null;
  capturedWidth: number | null;
  capturedHeight: number | null;
  encoder: string | null;
  codec: string | null;
  qualityLimitation: string | null;
  candidateType: string | null;
  framesDropped: number | null;
  processCpu: number | null;
  processMemoryMB: number | null;
}

export interface MirrorStartOptions {
  sourceId: string;
  audio: boolean;
  width: number;
  height: number;
  fps: number;
  mode: QualityMode;
}

export interface CommandResult {
  ok: boolean;
  message: string;
  status?: RemoteStatus;
  apps?: Array<{ id: string; name: string }>;
  volumeWorks?: boolean;
  volumeReason?: string;
  muteWorks?: boolean;
  muteReason?: string;
  streamVolume?: number;
}
