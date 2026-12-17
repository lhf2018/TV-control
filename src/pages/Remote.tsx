import { useState } from 'react';
import { REMOTE_BUTTONS, remoteButtonLabel, remoteButtonState, type RemoteButtonId } from '../../shared/remoteButtons';
import { useApp } from '../state';

const PAD: RemoteButtonId[] = ['up', 'left', 'ok', 'right', 'down'];

export function RemotePage() {
  const { api, selected, remote, setRemote } = useApp();
  const [result, setResult] = useState('还没有发送指令');
  const [confirmPower, setConfirmPower] = useState(false);
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const connected = remote.state === 'connected';

  async function send(id: RemoteButtonId, extra?: { appId?: string; hdmiPort?: number }): Promise<void> {
    const state = remoteButtonState(selected, id, connected);
    if (!state.enabled) {
      setResult(state.reason);
      return;
    }
    if (id === 'power') {
      setConfirmPower(true);
      return;
    }
    if (!api || !selected) return;
    if (!connected && selected.capabilities.remoteProtocol && selected.capabilities.remoteProtocol !== 'dlna') {
      const joined = await api.remoteConnect(selected.id);
      setRemote({ state: joined.ok ? 'connected' : 'error', message: joined.message, apps: joined.apps });
      if (!joined.ok) {
        setResult(joined.message);
        if (joined.message.includes('配对码')) setShowPin(true);
        return;
      }
    }
    const command = id === 'hdmi1' || id === 'hdmi2' || id === 'hdmi3' ? id : id;
    const response = await api.remoteCommand(command, extra);
    setResult(response.message);
    if (response.status) setRemote({ ...remote, state: 'status', status: response.status, message: response.message });
  }

  const disabled = REMOTE_BUTTONS.filter((id) => !remoteButtonState(selected, id, connected).enabled);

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
          <button className="remote-key power" type="button" disabled={!remoteButtonState(selected, 'power', connected).enabled} onClick={() => void send('power')}>电源</button>
          <div className="row">
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'volumeUp', connected).enabled} onClick={() => void send('volumeUp')}>音量+</button>
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'mute', connected).enabled} onClick={() => void send('mute')}>静音</button>
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'volumeDown', connected).enabled} onClick={() => void send('volumeDown')}>音量-</button>
          </div>
          <div className="row">
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'home', connected).enabled} onClick={() => void send('home')}>主页</button>
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'back', connected).enabled} onClick={() => void send('back')}>返回</button>
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'source', connected).enabled} onClick={() => void send('source')}>信号源</button>
          </div>
          <div className="dpad">
            {PAD.map((id) => (
              <button key={id} type="button" className={id === 'ok' ? 'ok' : id} disabled={!remoteButtonState(selected, id, connected).enabled} onClick={() => void send(id)}>
                {id === 'ok' ? 'OK' : remoteButtonLabel(id)}
              </button>
            ))}
          </div>
          <div className="row">
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'rewind', connected).enabled} onClick={() => void send('rewind')}>快退</button>
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'play', connected).enabled} onClick={() => void send('play')}>播放</button>
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'pause', connected).enabled} onClick={() => void send('pause')}>暂停</button>
            <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'fastForward', connected).enabled} onClick={() => void send('fastForward')}>快进</button>
          </div>
          <div className="row">
            {[1, 2, 3].map((port) => {
              const id = `hdmi${port}` as RemoteButtonId;
              return <button key={id} className="remote-key" type="button" disabled={!remoteButtonState(selected, id, connected).enabled} onClick={() => void send(id)}>{`HDMI ${port}`}</button>;
            })}
          </div>
          <button className="remote-key" type="button" disabled={!remoteButtonState(selected, 'unmute', connected).enabled} onClick={() => void send('unmute')}>取消静音</button>
        </div>
        <div className="stack">
          <div className="panel">
            <h3>{selected ? selected.name : '未选择电视'}</h3>
            <p>{remote.message || selected?.capabilities.remoteReason || '请先选择电视。'}</p>
            <div className="row">
              <button className="btn primary" type="button" disabled={!selected?.capabilities.remote} onClick={() => void api?.remoteConnect(selected!.id).then((response) => {
                setRemote({ state: response.ok ? 'connected' : 'error', deviceId: selected?.id, message: response.message, apps: response.apps });
                setResult(response.message);
                if (response.message.includes('配对码')) setShowPin(true);
              })}>连接遥控器</button>
              <button className="btn ghost" type="button" disabled={remote.state === 'idle' || remote.state === 'disconnected'} onClick={() => void api?.remoteDisconnect().then(() => setRemote({ state: 'disconnected', message: '遥控已断开' }))}>断开</button>
              <button className="btn ghost" type="button" disabled={remote.state !== 'connected' && remote.state !== 'status'} onClick={() => void api?.remoteCommand('status').then((response) => {
                setResult(response.message);
                if (response.status) setRemote({ state: 'status', message: response.message, status: response.status });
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
            {disabled.length === 0 ? <p>当前协议下这些按键都可以发送。电视是否执行，要看它自己的返回信息。</p> : (
              <ul className="reason-list">
                {disabled.map((id) => <li key={id}><b>{remoteButtonLabel(id)}</b>：{remoteButtonState(selected, id, connected).reason}</li>)}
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
            <p>确定向「{selected?.name}」发送一次电源指令？10 秒内不能再次发送，程序也不会连续开关机。</p>
            <p className="muted">{selected?.capabilities.powerReason}</p>
            <div className="row">
              <button className="btn ghost" type="button" onClick={() => setConfirmPower(false)}>取消</button>
              <button className="btn danger" type="button" onClick={() => {
                setConfirmPower(false);
                void api?.remoteCommand('power').then((response) => setResult(response.message));
              }}>发送</button>
            </div>
          </div>
        </div>
      ) : null}
      {showPin || remote.state === 'waiting-pin' ? (
        <div className="modal">
          <div className="modal-card">
            <h3>输入电视上的配对码</h3>
            <p>配对码只来自电视屏幕。程序不会跳过，也不会自己猜。</p>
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
