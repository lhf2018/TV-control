import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { MediaItem, RemoteEvent, SystemCapabilities, TvDevice } from '../shared/types';

function on<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  getVersion: () => ipcRenderer.invoke('app:version') as Promise<string>,
  getLaunch: () => ipcRenderer.invoke('app:launch') as Promise<{ selfTest: boolean }>,
  getCapabilities: () => ipcRenderer.invoke('system:capabilities') as Promise<SystemCapabilities>,
  getUsage: () => ipcRenderer.invoke('system:usage') as Promise<{ cpuPercent: number; memoryMB: number }>,
  encoderSnapshot: () => ipcRenderer.invoke('system:encoder-snapshot') as Promise<{ ok: boolean; text: string }>,
  openSystemProject: () => ipcRenderer.invoke('system:project') as Promise<{ ok: boolean; message: string }>,
  startDiscovery: () => ipcRenderer.invoke('discovery:start') as Promise<void>,
  stopDiscovery: () => ipcRenderer.invoke('discovery:stop') as Promise<void>,
  getDevices: () => ipcRenderer.invoke('discovery:get') as Promise<TvDevice[]>,
  rememberDevice: (id: string) => ipcRenderer.invoke('devices:remember', id) as Promise<void>,
  forgetDevice: (id: string) => ipcRenderer.invoke('devices:forget', id) as Promise<void>,
  forgetAllDevices: () => ipcRenderer.invoke('devices:forget-all') as Promise<void>,
  onDevices: (callback: (devices: TvDevice[]) => void) => on('devices:update', callback),
  onLog: (callback: (line: string) => void) => on('log', callback),
  getLogs: () => ipcRenderer.invoke('log:get') as Promise<string[]>,
  getSources: () => ipcRenderer.invoke('capture:sources'),
  prepareCapture: (payload: { sourceId: string; audio: boolean }) => ipcRenderer.invoke('capture:prepare', payload) as Promise<void>,
  serverInfo: () => ipcRenderer.invoke('server:info') as Promise<{ port: number; pageUrl: string; host: string }>,
  beginSession: (deviceId?: string) => ipcRenderer.invoke('server:begin-session', deviceId) as Promise<{ code: string; pageUrl: string; wsUrl: string }>,
  endSession: () => ipcRenderer.invoke('server:end-session') as Promise<void>,
  startDlnaLive: (payload: {
    deviceId: string;
    sourceId: string;
    width: number;
    height: number;
    fps: number;
    mode: 'low' | 'balanced' | 'high';
    audio: boolean;
  }) => ipcRenderer.invoke('mirror:dlna-start', payload),
  stopDlnaLive: () => ipcRenderer.invoke('mirror:dlna-stop'),
  getDlnaLiveStatus: () => ipcRenderer.invoke('mirror:dlna-status'),
  onDlnaLive: (callback: (status: unknown) => void) => on('dlna-live:status', callback),
  openSimulator: () => ipcRenderer.invoke('server:simulator') as Promise<void>,
  closeSimulator: () => ipcRenderer.invoke('server:simulator-close') as Promise<void>,
  pickMedia: () => ipcRenderer.invoke('media:pick') as Promise<MediaItem[]>,
  addDroppedMedia: (files: File[]) => {
    const paths = files.map((file) => webUtils.getPathForFile(file));
    if (paths.some((file) => !file)) return Promise.reject(new Error('请从 Windows 文件资源管理器拖入本机文件。'));
    return ipcRenderer.invoke('media:add-paths', paths) as Promise<{ items: MediaItem[]; errors: string[] }>;
  },
  castMedia: (payload: { deviceId: string; transport: 'dlna' | 'cast'; items: MediaItem[] }) => ipcRenderer.invoke('media:cast', payload),
  mediaControl: (command: 'play' | 'pause' | 'stop' | 'next' | 'previous' | 'seekForward' | 'seekBack') => ipcRenderer.invoke('media:control', command),
  onMedia: (callback: (status: unknown) => void) => on('media:status', callback),
  remoteConnect: (deviceId: string) => ipcRenderer.invoke('remote:connect', deviceId),
  remoteSubmitPin: (pin: string) => ipcRenderer.invoke('remote:pin', pin),
  remoteCommand: (command: string, extra?: { appId?: string; hdmiPort?: number; appLink?: string }) => ipcRenderer.invoke('remote:command', command, extra),
  remoteDisconnect: () => ipcRenderer.invoke('remote:disconnect') as Promise<void>,
  onRemote: (callback: (event: RemoteEvent) => void) => on('remote:event', callback),
  copyText: (text: string) => ipcRenderer.invoke('app:copy', text) as Promise<void>,
  setMirroring: (active: boolean) => ipcRenderer.invoke('tray:mirroring', active) as Promise<void>,
  saveSelfTest: (result: unknown) => ipcRenderer.invoke('app:selftest-result', result) as Promise<string>,
  finishSelfTest: (code: number) => ipcRenderer.invoke('app:selftest-exit', code) as Promise<void>,
  onStopRequest: (callback: () => void) => on('mirror:stop-request', callback)
};

contextBridge.exposeInMainWorld('tvControl', api);

export type TvApi = typeof api;
