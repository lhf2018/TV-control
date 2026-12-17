import { useEffect, useState } from 'react';
import { FRAME_RATES, QUALITY_PROFILES, RESOLUTIONS, type QualityMode } from '../../shared/constants';
import { optionAllowed } from '../../shared/quality';
import type { CaptureSource } from '../../shared/types';
import { useApp } from '../state';

interface DlnaLiveStatus {
  active?: boolean;
  phase?: string;
  message?: string;
  streamUrl?: string;
  encoder?: string;
  capture?: string;
  deviceName?: string;
  bytesPushed?: number;
  viewers?: number;
  audioPath?: string;
}

export function MirrorPage() {
  const { api, selected, capabilities, mirror, session, server } = useApp();
  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [mode, setMode] = useState<QualityMode>('balanced');
  const [resolution, setResolution] = useState('1080p');
  const [fps, setFps] = useState(30);
  const [audio, setAudio] = useState(true);
  const [error, setError] = useState('');
  const [simMessage, setSimMessage] = useState('');
  const [dlna, setDlna] = useState<DlnaLiveStatus>({ active: false, phase: 'idle', message: '' });

  async function refresh(): Promise<void> {
    if (!api) return;
    const list = await api.getSources();
    setSources(list);
    setSourceId((current) => current || list.find((item) => item.type === 'screen')?.id || list[0]?.id || '');
  }

  useEffect(() => {
    void refresh().catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
  }, [api]);

  useEffect(() => {
    if (!api?.onDlnaLive) return;
    void api.getDlnaLiveStatus().then((status) => setDlna(status as DlnaLiveStatus)).catch(() => undefined);
    return api.onDlnaLive((status) => setDlna(status as DlnaLiveStatus));
  }, [api]);

  const source = sources.find((item) => item.id === sourceId) ?? null;
  const display = capabilities?.displays.find((item) => item.id === source?.displayId) ?? null;
  const displayWidth = source?.pixelWidth ?? display?.width ?? null;
  const displayHeight = source?.pixelHeight ?? display?.height ?? null;
  const refreshRate = display?.refreshRate ?? source?.refreshRate ?? null;
  const chosen = RESOLUTIONS.find((item) => item.id === resolution) ?? RESOLUTIONS[1];
  const decision = optionAllowed(mode, chosen.width, chosen.height, fps, displayWidth, displayHeight, refreshRate);
  const canDlna = Boolean(selected?.capabilities.dlnaLiveDesktop);
  const busy = mirror.phase === 'starting' || mirror.phase === 'waiting' || mirror.phase === 'connecting' || mirror.phase === 'live' || mirror.phase === 'paused' || Boolean(dlna.active);

  useEffect(() => {
    const video = document.querySelector<HTMLVideoElement>('#preview');
    if (video) video.srcObject = mirror.preview;
  }, [mirror.preview]);

  async function startDlna(): Promise<void> {
    if (!api || !source || !selected) {
      setError(api ? '请先在首页选中一台支持 DLNA 的电视' : '请在桌面程序里开始采集');
      return;
    }
    if (!decision.ok) {
      setError(decision.reason);
      return;
    }
    setError('');
    try {
      await session?.stop();
      const result = await api.startDlnaLive({
        deviceId: selected.id,
        sourceId: source.id,
        audio,
        width: chosen.width,
        height: chosen.height,
        fps,
        mode
      });
      setDlna((result.status as DlnaLiveStatus) || { active: result.ok, message: result.message });
      if (!result.ok) setError(result.message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  async function startBrowser(): Promise<void> {
    if (!session || !source) {
      setError(api ? '还没有可采集的画面来源' : '请在桌面程序里开始采集');
      return;
    }
    if (!decision.ok) {
      setError(decision.reason);
      return;
    }
    setError('');
    try {
      await api?.stopDlnaLive();
      await session.start({
        sourceId: source.id,
        audio,
        width: chosen.width,
        height: chosen.height,
        fps,
        mode
      }, selected?.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>实时投屏</h1>
          <p>有 DLNA 的电视可一键直投桌面，不用开浏览器。浏览器接收页留给没有 DLNA、或你想用低延迟 WebRTC 的情况。</p>
        </div>
      </div>
      {selected ? (
        <div className={canDlna ? 'banner ok' : 'banner warn'}>
          目标：{selected.name}。
          {canDlna ? selected.capabilities.dlnaLiveDesktopReason : selected.capabilities.browserReceiverReason}
        </div>
      ) : (
        <div className="banner">先在首页选中电视。支持 DLNA 的设备点「一键投到电视」即可，电视端不用再操作。</div>
      )}
      <div className="split">
        <div className="panel">
          <div className="video-frame">
            <video id="preview" muted autoPlay playsInline />
            {!mirror.preview ? <div className="empty overlay">本地预览会在浏览器投屏开始后出现。DLNA 直投时预览在电视上，本页用状态文字确认。</div> : null}
          </div>
          <p className="muted">本地预览已静音。受 DRM 保护的画面可能是黑屏，程序不会绕过这个限制。</p>
        </div>
        <div className="stack">
          <div className="panel">
            <h3>画面来源</h3>
            <div className="source-list">
              {sources.map((item) => (
                <button key={item.id} type="button" className={item.id === sourceId ? 'source on' : 'source'} onClick={() => setSourceId(item.id)}>
                  {item.thumbnail ? <img src={item.thumbnail} alt="" /> : <span className="thumb" />}
                  <span>
                    <b>{item.type === 'screen' ? '显示器' : '窗口'}</b>
                    <small>{item.name}</small>
                    <small>{item.pixelWidth ? `${item.pixelWidth}×${item.pixelHeight}` : '窗口尺寸以实际统计为准'}</small>
                  </span>
                </button>
              ))}
            </div>
            <button className="btn ghost small" type="button" onClick={() => void refresh()}>刷新来源</button>
          </div>
          <div className="panel">
            <h3>画质</h3>
            <div className="seg">
              {QUALITY_PROFILES.map((item) => (
                <button key={item.id} type="button" className={mode === item.id ? 'on' : ''} onClick={() => setMode(item.id)}>{item.label}</button>
              ))}
            </div>
            <p className="muted">{decision.reason}</p>
            <div className="seg">
              {RESOLUTIONS.map((item) => {
                const allowed = optionAllowed(mode, item.width, item.height, fps, displayWidth, displayHeight, refreshRate);
                return <button key={item.id} type="button" disabled={!allowed.ok} className={resolution === item.id ? 'on' : ''} onClick={() => setResolution(item.id)} title={allowed.reason}>{item.label}</button>;
              })}
            </div>
            <div className="seg">
              {FRAME_RATES.map((item) => {
                const allowed = optionAllowed(mode, chosen.width, chosen.height, item, displayWidth, displayHeight, refreshRate);
                return <button key={item} type="button" disabled={!allowed.ok} className={fps === item ? 'on' : ''} onClick={() => setFps(item)} title={allowed.reason}>{item} FPS</button>;
              })}
            </div>
            <label className="switch">
              <input type="checkbox" checked={audio} onChange={(event) => setAudio(event.target.checked)} />
              <span>传输系统声音</span>
            </label>
            <p className="muted">浏览器投屏与 DLNA 直投都会尽量采集系统声音（Virtual audio desktop）。投屏后可用遥控器页的音量±立刻调节电脑音量。</p>
            {refreshRate === null ? <p className="muted">没有测到这块屏幕的刷新率，60 帧是否划算要看下面的统计帧率。</p> : null}
          </div>
        </div>
      </div>
      <div className="row spread-top">
        <button className="btn primary" type="button" disabled={!api || !canDlna || !decision.ok || busy} onClick={() => void startDlna()}>一键投到电视</button>
        <button className="btn ghost" type="button" disabled={busy || !decision.ok} onClick={() => void startBrowser()}>浏览器投屏</button>
        <button className="btn ghost" type="button" disabled={mirror.phase !== 'live' && mirror.phase !== 'waiting' && mirror.phase !== 'connecting'} onClick={() => session?.pause()}>暂停</button>
        <button className="btn ghost" type="button" disabled={mirror.phase !== 'paused'} onClick={() => session?.resume()}>继续</button>
        <button
          className="btn danger"
          type="button"
          disabled={!busy && mirror.phase !== 'error' && dlna.phase !== 'error'}
          onClick={() => {
            void session?.stop();
            void api?.stopDlnaLive();
          }}
        >
          停止
        </button>
        <button className="btn ghost" type="button" disabled={!api} onClick={() => void api?.openSimulator().then((result) => setSimMessage(result.message))}>打开模拟接收端</button>
      </div>
      {error ? <div className="banner bad">{error}</div> : null}
      {simMessage ? <div className="banner">{simMessage}</div> : null}
      {dlna.active || dlna.phase === 'error' || dlna.message ? (
        <div className={dlna.phase === 'error' ? 'banner bad' : 'banner ok'}>
          DLNA 直投：{dlna.message || '进行中'}
          {dlna.encoder ? ` · 编码 ${dlna.encoder}` : ''}
          {dlna.capture ? ` · 采集 ${dlna.capture}` : ''}
          {dlna.audioPath ? ` · 声音 ${dlna.audioPath === 'anullsrc' ? '无（静音轨）' : dlna.audioPath}` : ''}
          {typeof dlna.bytesPushed === 'number' ? ` · 已推 ${(dlna.bytesPushed / 1024 / 1024).toFixed(1)} MB` : ''}
          {typeof dlna.viewers === 'number' ? ` · 电视拉取连接 ${dlna.viewers}` : ''}
        </div>
      ) : null}
      {mirror.code ? (
        <div className="code-card">
          <span>连接码</span>
          <strong>{mirror.code}</strong>
          <p>浏览器投屏才需要：在电视浏览器打开 {mirror.pageUrl || server?.pageUrl} ，输入这 6 位数字。</p>
          <button className="btn ghost small" type="button" onClick={() => void api?.copyText(mirror.pageUrl || server?.pageUrl || '')}>复制地址</button>
        </div>
      ) : null}
      <div className="banner">{mirror.message}{mirror.capturePath ? ` · 采集路径：${mirror.capturePath}` : ''}{mirror.audioError ? ` · ${mirror.audioError}` : ''}</div>
      <div className="stats">
        {mirror.lines.map((line) => (
          <div key={line.label} className={line.measured ? 'stat' : 'stat unmeasured'}>
            <em>{line.label}</em>
            <b>{line.value}</b>
          </div>
        ))}
      </div>
    </section>
  );
}
