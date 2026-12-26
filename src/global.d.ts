import type { CaptureSource, CommandResult, MediaItem, MediaStatus, RemoteEvent, SystemCapabilities, TvDevice } from '../shared/types';
import type { MirrorStartOptions } from '../shared/types';

export interface TvControlApi {
  getVersion(): Promise<string>;
  getLaunch(): Promise<{ selfTest: boolean }>;
  getCapabilities(): Promise<SystemCapabilities>;
  getUsage(): Promise<{ cpuPercent: number; memoryMB: number }>;
  encoderSnapshot(): Promise<{ ok: boolean; text: string }>;
  openSystemProject(): Promise<{ ok: boolean; message: string }>;
  startDiscovery(): Promise<void>;
  stopDiscovery(): Promise<void>;
  getDevices(): Promise<TvDevice[]>;
  rememberDevice(id: string): Promise<void>;
  forgetDevice(id: string): Promise<void>;
  forgetAllDevices(): Promise<void>;
  onDevices(callback: (devices: TvDevice[]) => void): () => void;
  onLog(callback: (line: string) => void): () => void;
  getLogs(): Promise<string[]>;
  getSources(): Promise<CaptureSource[]>;
  prepareCapture(payload: { sourceId: string; audio: boolean }): Promise<void>;
  serverInfo(): Promise<{ port: number; pageUrl: string; host: string }>;
  beginSession(deviceId?: string): Promise<{ code: string; pageUrl: string; wsUrl: string }>;
  endSession(): Promise<void>;
  startDlnaLive(payload: {
    deviceId: string;
    sourceId: string;
    width: number;
    height: number;
    fps: number;
    mode: 'low' | 'balanced' | 'high';
    audio: boolean;
  }): Promise<{ ok: boolean; message: string; status?: unknown }>;
  stopDlnaLive(): Promise<{ ok: boolean; message: string; status?: unknown }>;
  getDlnaLiveStatus(): Promise<unknown>;
  onDlnaLive(callback: (status: unknown) => void): () => void;
  openSimulator(): Promise<{ ok: boolean; message: string; code?: string; pageUrl?: string; wsUrl?: string }>;
  closeSimulator(): Promise<void>;
  pickMedia(): Promise<MediaItem[]>;
  addDroppedMedia(files: File[]): Promise<{ items: MediaItem[]; errors: string[] }>;
  castMedia(payload: { deviceId: string; transport: 'dlna' | 'cast'; items: MediaItem[] }): Promise<MediaStatus>;
  mediaControl(command: 'play' | 'pause' | 'stop' | 'next' | 'previous' | 'seekForward' | 'seekBack'): Promise<MediaStatus>;
  onMedia(callback: (status: MediaStatus) => void): () => void;
  remoteConnect(deviceId: string): Promise<CommandResult>;
  remoteSubmitPin(pin: string): Promise<CommandResult>;
  remoteCommand(command: string, extra?: { appId?: string; hdmiPort?: number; appLink?: string }): Promise<CommandResult>;
  remoteDisconnect(): Promise<void>;
  onRemote(callback: (event: RemoteEvent) => void): () => void;
  copyText(text: string): Promise<void>;
  setMirroring(active: boolean): Promise<void>;
  saveSelfTest(result: unknown): Promise<string>;
  finishSelfTest(code: number): Promise<void>;
  onStopRequest(callback: () => void): () => void;
}

declare global {
  interface Window {
    tvControl?: TvControlApi;
  }
}

export type { MirrorStartOptions };
