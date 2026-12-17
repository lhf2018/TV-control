import type { TvDevice } from '../../shared/types';

export function DeviceCard({
  device,
  selected,
  onMirror,
  onRemote
}: {
  device: TvDevice;
  selected: boolean;
  onMirror: () => void;
  onRemote: () => void;
}) {
  const caps = device.capabilities;
  return (
    <article className={selected ? 'device-card selected' : 'device-card'}>
      <div className="device-top">
        <div>
          <p className="brand">{device.brand}</p>
          <h3>{device.name}</h3>
          <p className="muted">{device.model}</p>
        </div>
        <span className={device.online ? 'status-dot on' : 'status-dot'}>{device.online ? '在线' : '离线'}</span>
      </div>
      <p className="muted">{device.discoveryDetail} · {device.address}</p>
      <div className="chips">
        <span className="chip bad">无原生桌面镜像</span>
        {caps.dlnaLiveDesktop ? <span className="chip ok">DLNA 桌面直投</span> : null}
        {caps.browserReceiver ? <span className="chip warn">浏览器接收</span> : null}
        {caps.dlnaMedia ? <span className="chip ok">DLNA 媒体</span> : null}
        {caps.googleCastMedia ? <span className="chip ok">Google Cast 媒体</span> : null}
        {caps.remote ? <span className="chip ok">遥控</span> : <span className="chip">无遥控</span>}
        {device.remembered ? <span className="chip">已记住</span> : null}
        {device.authorized ? <span className="chip ok">已授权</span> : null}
      </div>
      <p className="reason">{caps.screenMirrorNativeReason}</p>
      <div className="row">
        <button className="btn primary" type="button" onClick={onMirror} disabled={!device.online}>用它投屏</button>
        <button className="btn ghost" type="button" onClick={onRemote} disabled={!device.online}>遥控器</button>
      </div>
    </article>
  );
}
