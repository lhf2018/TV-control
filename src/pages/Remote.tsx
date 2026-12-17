import { useEffect, useState } from 'react';
import { REMOTE_BUTTONS, remoteButtonLabel, remoteButtonState, type RemoteButtonId } from '../../shared/remoteButtons';
import { useApp } from '../state';

const PAD: RemoteButtonId[] = ['up', 'left', 'ok', 'right', 'down'];

interface DlnaLiveStatus {
  active?: boolean;
  message?: string;
}

export function RemotePage() {
  const { api, selected, remote, setRemote, dlnaLiveActive, setPage } = useApp();
  const [result, setResult] = useState('还没有发送指令');
  const [confirmPower, setConfirmPower] = useState(false);
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [live, setLive] = useState<DlnaLiveStatus>({ active: dlnaLiveActive });
  const linked = remote.state === 'connected' || remote.state === 'status' || remote.state === 'waiting-approval' || remote.state === 'waiting-pin';
  const casting = Boolean(dlnaLiveActive || live.active);
  const limits = {
    volumeWorks: remote.volumeWorks,
    volumeReason: remote.volumeReason,
    muteWorks: remote.muteWorks,
    muteReason: remote.muteReason,
    // DLNA 电视扬声器音量无效时，仍允许调电脑系统/推流音量
    streamVolumeEnabled: true
  };
  const dlnaOnly = selected?.capabilities.remoteProtocol === 'dlna';

  useEffect(() => {
    if (!api?.onDlnaLive) return;
    void api.getDlnaLiveStatus().then((status) => setLive(status as DlnaLiveStatus)).catch(() => undefined);
    return api.onDlnaLive((status) => setLive(status as DlnaLiveStatus));
  }, [api]);

  useEffect(() => {
    setLive((current) => ({ ...current, active: dlnaLiveActive || current.active }));
  }, [dlnaLiveActive]);

  useEffect(() => {
    if (!api || !selected?.capabilities.remote) return;
    if (linked && remote.deviceId && (remote.deviceId === selected.id || selected.aliases.includes(remote.deviceId))) return;
    let cancelled = false;
    void api.remoteConnect(selected.id).then((response) => {
      if (cancelled) return;
      setRemote({
        state: response.ok ? 'connected' : 'error',
        deviceId: selected.id,
        message: response.message,
        apps: response.apps,
        volumeWorks: response.volumeWorks,
        volumeReason: response.volumeReason,
        muteWorks: response.muteWorks,
        muteReason: response.muteReason,
        streamVolume: response.streamVolume
      });
      setResult(response.message);
      if (response.message.includes('配对码')) setShowPin(true);
    });
    return () => {
      cancelled = true;
    };
  }, [api, selected?.id]);

  function buttonState(id: RemoteButtonId) {
    return remoteButtonState(selected, id, linked, limits);
  }

  async function ensureLink(): Promise<boolean> {
    if (!api || !selected) return false;
    if (linked) return true;
    const joined = await api.remoteConnect(selected.id);
    setRemote({
      state: joined.ok ? 'connected' : 'error',
      deviceId: selected.id,
      message: joined.message,
      apps: joined.apps,
        volumeWorks: joined.volumeWorks,
        volumeReason: joined.volumeReason,
        muteWorks: joined.muteWorks,
        muteReason: joined.muteReason,
        streamVolume: joined.streamVolume
      });
      setResult(joined.message);
      if (joined.message.includes('配对码')) setShowPin(true);
      return joined.ok;
    }

  async function send(id: RemoteButtonId, extra?: { appId?: string; hdmiPort?: number }): Promise<void> {
    const state = buttonState(id);
    if (!state.enabled) {
      setResult(state.reason);
      return;
    }
    if (id === 'power') {
      setConfirmPower(true);
      return;
    }
    if (!api || !selected) return;
    if (!(await ensureLink())) return;
    const response = await api.remoteCommand(id, extra);
    setResult(response.message);
    if (response.status) {
      setRemote((current) => ({
        ...current,
        state: 'connected',
        message: response.message,
        status: response.status,
        volumeWorks: response.volumeWorks ?? current.volumeWorks,
        volumeReason: response.volumeReason ?? current.volumeReason,
        muteWorks: response.muteWorks ?? current.muteWorks,
        muteReason: response.muteReason ?? current.muteReason,
        streamVolume: response.streamVolume ?? current.streamVolume
      }));
    } else if (response.streamVolume !== undefined) {
      setRemote((current) => ({ ...current, streamVolume: response.streamVolume, message: response.message }));
    }
  }

  async function mediaAction(command: 'play' | 'pause' | 'stop'): Promise<void> {
    if (!api || !selected) {
      setResult('请先选择电视');
      return;
    }
    if (!(await ensureLink())) return;
    const response = await api.remoteCommand(command);
    setResult(response.message);
    if (response.status) {
      setRemote((current) => ({
        ...current,
        state: 'connected',
        message: response.message,
        status: response.status
      }));
    }
  }

  const disabled = REMOTE_BUTTONS.filter((id) => !buttonState(id).enabled);
  const liveCasting = Boolean(live.active || casting);

  if (dlnaOnly) {
    return (
      <section>
        <div className="page-head">
          <div>
            <h1>媒体遥控</h1>
            <p>这台电视没有方向键级系统遥控。可用：静音、电脑/投屏音量、播放/暂停/停止。</p>
          </div>
        </div>
        <div className={liveCasting ? 'banner ok' : 'banner warn'}>
          {liveCasting
            ? `正在投屏到「${selected?.name}」。音量±调节电脑系统音量（桌面声会立刻在电视上变响/变轻）；静音走电视 DLNA；播放/暂停/停止控制这次投屏。`
            : `请先「一键投到电视」。投屏后音量±会立刻改变电视听到的电脑声音。电视自身扬声器总音量仍需实体遥控。`}
        </div>
        <div className="remote-layout">
          <div className="remote-device media-remote">
            <p className="muted">目标</p>
            <h2>{selected?.name || '未选择电视'}</h2>
            <div className="row" style={{ width: '100%' }}>
              <button className="btn ghost media-btn" type="button" disabled={!buttonState('volumeDown').enabled} onClick={() => void send('volumeDown')}>音量-</button>
              <button className="btn ghost media-btn" type="button" disabled={!buttonState('mute').enabled} onClick={() => void send('mute')}>静音</button>
              <button className="btn ghost media-btn" type="button" disabled={!buttonState('unmute').enabled} onClick={() => void send('unmute')}>取消静音</button>
              <button className="btn ghost media-btn" type="button" disabled={!buttonState('volumeUp').enabled} onClick={() => void send('volumeUp')}>音量+</button>
            </div>
            <p className="muted">电脑/投屏音量 {typeof remote.streamVolume === 'number' ? remote.streamVolume : typeof remote.status?.volume === 'number' ? remote.status.volume : liveCasting ? '可调' : '—'}</p>
            <div className="media-keys">
              <button className="btn primary media-btn" type="button" disabled={!selected} onClick={() => void mediaAction('play')}>播放 / 继续</button>
              <button className="btn ghost media-btn" type="button" disabled={!selected} onClick={() => void mediaAction('pause')}>暂停</button>
              <button className="btn danger media-btn" type="button" disabled={!selected} onClick={() => void mediaAction('stop')}>停止投屏</button>
            </div>
            <button className="btn ghost" type="button" onClick={() => setPage('mirror')}>去实时投屏</button>
          </div>
          <div className="stack">
            <div className="panel">
              <h3>连接状态</h3>
              <p>{remote.message || '正在连接 DLNA 控制…'}</p>
              <div className="kv">
                <div><span>播放状态</span><b>{remote.status?.transport || (liveCasting ? '投屏中' : '未报告')}</b></div>
                <div><span>静音</span><b>{remote.status?.muted === undefined ? (remote.muteWorks === false ? '接口无效' : '未报告') : remote.status.muted ? '是' : '否'}</b></div>
                <div><span>扬声器音量</span><b>{remote.volumeWorks === false ? '需实体遥控' : remote.status?.volume ?? '未探测'}</b></div>
                <div><span>电脑/投屏音量</span><b>{remote.streamVolume ?? remote.status?.volume ?? (liveCasting ? '可调' : '—')}</b></div>
              </div>
              <button
                className="btn ghost small"
                type="button"
                disabled={!linked}
                onClick={() => void api?.remoteCommand('status').then((response) => {
                  setResult(response.message);
                  if (response.status) {
                    setRemote((current) => ({ ...current, state: 'connected', message: response.message, status: response.status }));
                  }
                })}
              >
                读取状态
              </button>
            </div>
            <div className="panel">
              <h3>能力说明</h3>
              <ul className="reason-list">
                <li><b>静音</b>：DLNA 静音接口可用。</li>
                <li><b>音量±</b>：改电脑系统音量；投屏时电视立刻跟着变。</li>
                <li><b>扬声器总音量</b>：这台电视 DLNA SetVolume 无效，请用实体遥控。</li>
                <li><b>方向键 / 主页</b>：没有系统遥控协议。</li>
              </ul>
            </div>
            <div className="banner">{result}</div>
            {live.message ? <div className="banner">{live.message}</div> : null}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>电视遥控器</h1>
          <p>只发送这台电视已经声明的协议。不支持的键会停用，并写明原因。</p>
        </div>
      </div>
      <div className="remote-layout">
        <div className="remote-device">
          <button className="remote-key power" type="button" disabled={!buttonState('power').enabled} onClick={() => void send('power')}>电源</button>
          <div className="row">
            <button className="remote-key" type="button" disabled={!buttonState('volumeUp').enabled} onClick={() => void send('volumeUp')}>音量+</button>
            <button className="remote-key" type="button" disabled={!buttonState('mute').enabled} onClick={() => void send('mute')}>静音</button>
            <button className="remote-key" type="button" disabled={!buttonState('volumeDown').enabled} onClick={() => void send('volumeDown')}>音量-</button>
          </div>
          <div className="row">
            <button className="remote-key" type="button" disabled={!buttonState('home').enabled} onClick={() => void send('home')}>主页</button>
            <button className="remote-key" type="button" disabled={!buttonState('back').enabled} onClick={() => void send('back')}>返回</button>
            <button className="remote-key" type="button" disabled={!buttonState('source').enabled} onClick={() => void send('source')}>信号源</button>
          </div>
          <div className="dpad">
            {PAD.map((id) => (
              <button key={id} type="button" className={id === 'ok' ? 'ok' : id} disabled={!buttonState(id).enabled} onClick={() => void send(id)}>
                {id === 'ok' ? 'OK' : remoteButtonLabel(id)}
              </button>
            ))}
          </div>
          <div className="row">
            <button className="remote-key" type="button" disabled={!buttonState('rewind').enabled} onClick={() => void send('rewind')}>快退</button>
            <button className="remote-key" type="button" disabled={!buttonState('play').enabled} onClick={() => void send('play')}>播放</button>
            <button className="remote-key" type="button" disabled={!buttonState('pause').enabled} onClick={() => void send('pause')}>暂停</button>
            <button className="remote-key" type="button" disabled={!buttonState('fastForward').enabled} onClick={() => void send('fastForward')}>快进</button>
          </div>
          <div className="row">
            {[1, 2, 3].map((port) => {
              const id = `hdmi${port}` as RemoteButtonId;
              return <button key={id} className="remote-key" type="button" disabled={!buttonState(id).enabled} onClick={() => void send(id)}>{`HDMI ${port}`}</button>;
            })}
          </div>
          <button className="remote-key" type="button" disabled={!buttonState('unmute').enabled} onClick={() => void send('unmute')}>取消静音</button>
        </div>
        <div className="stack">
          <div className="panel">
            <h3>{selected ? selected.name : '未选择电视'}</h3>
            <p>{remote.message || selected?.capabilities.remoteReason || '请先选择电视。'}</p>
            <div className="row">
              <button className="btn primary" type="button" disabled={!selected?.capabilities.remote} onClick={() => void ensureLink()}>连接遥控器</button>
              <button className="btn ghost" type="button" disabled={remote.state === 'idle' || remote.state === 'disconnected'} onClick={() => void api?.remoteDisconnect().then(() => setRemote({ state: 'disconnected', message: '遥控已断开' }))}>断开</button>
              <button className="btn ghost" type="button" disabled={!linked} onClick={() => void api?.remoteCommand('status').then((response) => {
                setResult(response.message);
                if (response.status) setRemote((current) => ({ ...current, state: 'connected', message: response.message, status: response.status }));
              })}>读取状态</button>
            </div>
            <div className="kv">
              <div><span>音量</span><b>{remote.status?.volume ?? '未报告'}</b></div>
              <div><span>静音</span><b>{remote.status?.muted === undefined ? '未报告' : remote.status.muted ? '是' : '否'}</b></div>
              <div><span>电源</span><b>{remote.status?.power || '未报告'}</b></div>
              <div><span>播放</span><b>{remote.status?.transport || '未报告'}</b></div>
              <div><span>进度</span><b>{remote.status?.position || '未报告'}</b></div>
              <div><span>应用</span><b>{remote.status?.app || '未报告'}</b></div>
            </div>
          </div>
          <div className="panel">
            <h3>不可用的功能</h3>
            {disabled.length === 0 ? <p>当前协议下这些按键都可以发送。</p> : (
              <ul className="reason-list">
                {disabled.map((id) => <li key={id}><b>{remoteButtonLabel(id)}</b>：{buttonState(id).reason}</li>)}
              </ul>
            )}
          </div>
          {remote.apps && remote.apps.length > 0 ? (
            <div className="panel">
              <h3>电视返回的应用</h3>
              <div className="row wrap">
                {remote.apps.map((app) => (
                  <button key={app.id} className="btn ghost small" type="button" onClick={() => void api?.remoteCommand('launch', { appId: app.id }).then((response) => setResult(response.message))}>{app.name}</button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="banner">{result}</div>
        </div>
      </div>
      {confirmPower ? (
        <div className="modal">
          <div className="modal-card">
            <h3>发送电源指令</h3>
            <p>确定向「{selected?.name}」发送一次电源指令？10 秒内不能再次发送。</p>
            <div className="row">
              <button className="btn ghost" type="button" onClick={() => setConfirmPower(false)}>取消</button>
              <button className="btn danger" type="button" onClick={() => {
                setConfirmPower(false);
                void (async () => {
                  if (!(await ensureLink())) return;
                  const response = await api!.remoteCommand('power');
                  setResult(response.message);
                })();
              }}>发送</button>
            </div>
          </div>
        </div>
      ) : null}
      {showPin || remote.state === 'waiting-pin' ? (
        <div className="modal">
          <div className="modal-card">
            <h3>输入电视上的配对码</h3>
            <input value={pin} onChange={(event) => setPin(event.target.value)} inputMode="numeric" />
            <div className="row">
              <button className="btn ghost" type="button" onClick={() => setShowPin(false)}>关闭</button>
              <button className="btn primary" type="button" onClick={() => void api?.remoteSubmitPin(pin).then((response) => setResult(response.message))}>提交</button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
