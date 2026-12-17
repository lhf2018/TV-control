import { DeviceCard } from '../components/DeviceCard';
import { useApp } from '../state';

export function HomePage() {
  const { devices, selectedId, select, setPage, capabilities, api } = useApp();
  const online = devices.filter((device) => device.online);
  return (
    <section>
      <div className="page-head">
        <div>
          <h1>附近的电视</h1>
          <p>程序通过 SSDP/UPnP 和 mDNS 在局域网里找设备，不需要填写 IP，也不会扫描端口。</p>
        </div>
        {capabilities?.preferredLan ? <p className="muted">当前网卡 {capabilities.preferredLan.name} · {capabilities.preferredLan.address}</p> : <p className="muted">{api ? '正在读取网卡' : '浏览器预览没有采集能力'}</p>}
      </div>
      {online.length === 0 ? (
        <div className="radar-wrap">
          <div className="radar" />
          <div>
            <h2>正在搜索</h2>
            <p>请确认电视已开机，并和这台电脑接在同一个路由器上。没有发现设备时，这里不会显示示例电视。</p>
          </div>
        </div>
      ) : (
        <div className="card-grid">
          {online.map((device) => (
            <DeviceCard
              key={device.id}
              device={device}
              selected={device.id === selectedId}
              onMirror={() => {
                select(device.id);
                setPage('mirror');
              }}
              onRemote={() => {
                select(device.id);
                setPage('remote');
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}
