import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MediaItem, MediaStatus, PageId, RemoteEvent, SystemCapabilities, TvDevice } from '../shared/types';
import type { TvControlApi } from './global';
import { MirrorSession, type MirrorView } from './lib/mirrorSession';
import { runSelfTest } from './lib/selfTest';

interface AppContextValue {
  api: TvControlApi | null;
  page: PageId;
  setPage: (page: PageId) => void;
  devices: TvDevice[];
  selectedId: string | null;
  select: (id: string | null) => void;
  selected: TvDevice | null;
  capabilities: SystemCapabilities | null;
  logs: string[];
  server: { port: number; pageUrl: string; host: string } | null;
  mirror: MirrorView;
  session: MirrorSession | null;
  media: MediaStatus;
  setMedia: (status: MediaStatus) => void;
  playlist: MediaItem[];
  setPlaylist: (items: MediaItem[] | ((current: MediaItem[]) => MediaItem[])) => void;
  remote: RemoteEvent;
  setRemote: (event: RemoteEvent | ((current: RemoteEvent) => RemoteEvent)) => void;
  dlnaLiveActive: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);

const idleMirror: MirrorView = {
  phase: 'idle',
  message: '桌面程序未连接',
  code: null,
  pageUrl: null,
  audioOn: true,
  audioError: null,
  capturePath: null,
  preview: null,
  metrics: {
    framesEncoded: null,
    framesDecoded: null,
    bytesSent: null,
    bytesReceived: null,
    rttSeconds: null,
    packetsLost: null,
    fractionLost: null,
    actualFps: null,
    actualBitrate: null,
    audioBitrate: null,
    frameWidth: null,
    frameHeight: null,
    capturedWidth: null,
    capturedHeight: null,
    encoder: null,
    codec: null,
    qualityLimitation: null,
    candidateType: null,
    framesDropped: null,
    processCpu: null,
    processMemoryMB: null
  },
  lines: []
};

export function AppProvider({ children }: { children: ReactNode }) {
  const api = window.tvControl ?? null;
  const sessionRef = useRef<MirrorSession | null>(null);
  if (api && !sessionRef.current) sessionRef.current = new MirrorSession(api);
  const [page, setPage] = useState<PageId>('home');
  const [devices, setDevices] = useState<TvDevice[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [server, setServer] = useState<AppContextValue['server']>(null);
  const [mirror, setMirror] = useState<MirrorView>(sessionRef.current?.snapshot() ?? idleMirror);
  const [media, setMedia] = useState<MediaStatus>({ active: false, message: '还没有投放' });
  const [playlist, setPlaylist] = useState<MediaItem[]>([]);
  const [remote, setRemote] = useState<RemoteEvent>({ state: 'idle', message: '遥控未连接' });
  const [dlnaLiveActive, setDlnaLiveActive] = useState(false);
  const started = useRef(false);

  useEffect(() => sessionRef.current?.subscribe(() => setMirror(sessionRef.current!.snapshot())) ?? (() => undefined), []);

  useEffect(() => {
    if (!api || started.current) return;
    started.current = true;
    void api.getCapabilities().then(setCapabilities).catch((error) => setLogs((lines) => [...lines, String(error)]));
    void api.serverInfo().then(setServer).catch(() => undefined);
    void api.getLogs().then(setLogs).catch(() => undefined);
    void api.getDevices().then(setDevices).catch(() => undefined);
    void api.startDiscovery().catch(() => undefined);
    const offDevices = api.onDevices(setDevices);
    const offLog = api.onLog((line) => setLogs((lines) => [...lines.slice(-199), line]));
    const offMedia = api.onMedia(setMedia);
    const offRemote = api.onRemote(setRemote);
    const offStop = api.onStopRequest(() => {
      void sessionRef.current?.stop();
      void api.stopDlnaLive();
    });
    const offDlna = api.onDlnaLive((status) => {
      const active = Boolean((status as { active?: boolean }).active);
      setDlnaLiveActive(active);
      void api.setMirroring(active || sessionRef.current?.snapshot().phase === 'live');
    });
    void api.getLaunch().then(async (launch) => {
      if (!launch.selfTest || !sessionRef.current) return;
      const result = await runSelfTest(sessionRef.current, api);
      try {
        await api.saveSelfTest(result);
      } finally {
        await api.finishSelfTest(result.pass ? 0 : 1);
      }
    });
    return () => {
      offDevices();
      offLog();
      offMedia();
      offRemote();
      offStop();
      offDlna();
    };
  }, [api]);

  const selected = devices.find((device) => device.id === selectedId) ?? null;
  const value = useMemo<AppContextValue>(() => ({
    api,
    page,
    setPage,
    devices,
    selectedId,
    select: setSelectedId,
    selected,
    capabilities,
    logs,
    server,
    mirror,
    session: sessionRef.current,
    media,
    setMedia,
    playlist,
    setPlaylist,
    remote,
    setRemote,
    dlnaLiveActive
  }), [api, page, devices, selectedId, selected, capabilities, logs, server, mirror, media, playlist, remote, dlnaLiveActive]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('界面状态还没有准备好');
  return value;
}
