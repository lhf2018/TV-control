import { useApp } from '../state';

function formatTime(ts: number): string {
  if (!ts) return '未记录';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export function DevicesPage() {
  const { devices, api, select, selectedId } = useApp();
  return (
    <section>
      <div className="page-head">
        <div>
          <h1>设备管理</h1>
          <p>已记住的设备会排在前面。离线设备不会被当成可以投屏。</p>
        </div>
      </div>
      <div className="stack">
        {devices.length === 0 ? <div className="empty">还没有发现设备，也没有记住的设备。</div> : null}
        {devices.map((device) => (
          <article key={device.id} className={device.id === selectedId ? 'panel selected' : 'panel'}>
            <div className="spread">
              <div>
                <h3>{device.name}</h3>
                <p className="muted">{device.brand} · {device.model} · {device.online ? '在线' : '离线'}</p>
              </div>
              <div className="row">
                <button className="btn ghost small" type="button" onClick={() => select(device.id)}>选中</button>
                <button className="btn ghost small" type="button" onClick={() => void api?.rememberDevice(device.id)}>记住</button>
                <button className="btn ghost small" type="button" onClick={() => void api?.forgetDevice(device.id)}>忘记</button>
              </div>
            </div>
            <div className="kv">
              <div><span>发现方式</span><b>{device.discoveryDetail}</b></div>
              <div><span>地址</span><b>{device.address}</b></div>
              <div><span>最近出现</span><b>{formatTime(device.lastSeen)}</b></div>
              <div><span>授权</span><b>{device.authorized ? '已记住授权' : '尚未授权'}</b></div>
            </div>
            <ul className="reason-list">
              <li>{device.capabilities.screenMirrorNativeReason}</li>
              <li>{device.capabilities.browserReceiverReason}</li>
              <li>{device.capabilities.dlnaMediaReason}</li>
              <li>{device.capabilities.googleCastReason}</li>
              <li>{device.capabilities.remoteReason}</li>
              {device.capabilities.airplay ? <li>{device.capabilities.airplayReason}</li> : null}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}
