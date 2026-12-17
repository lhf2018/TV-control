import { HomePage } from './pages/Home';
import { DevicesPage } from './pages/Devices';
import { MirrorPage } from './pages/Mirror';
import { MediaPage } from './pages/Media';
import { RemotePage } from './pages/Remote';
import { SettingsPage } from './pages/Settings';
import { AppProvider, useApp } from './state';
import type { PageId } from '../shared/types';

const NAV: Array<{ id: PageId; label: string }> = [
  { id: 'home', label: '首页' },
  { id: 'devices', label: '设备管理' },
  { id: 'mirror', label: '实时投屏' },
  { id: 'media', label: '媒体投放' },
  { id: 'remote', label: '电视遥控器' },
  { id: 'settings', label: '设置' }
];

function Shell() {
  const { page, setPage, mirror, session, selected, dlnaLiveActive } = useApp();
  const casting = dlnaLiveActive || (mirror.phase !== 'idle' && mirror.phase !== 'error');
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span>LAN</span>
          <strong>电视投屏</strong>
        </div>
        <nav>
          {NAV.map((item) => (
            <button key={item.id} type="button" className={page === item.id ? 'active' : ''} onClick={() => setPage(item.id)}>
              {item.label}
            </button>
          ))}
        </nav>
      </aside>
      <main>
        <header className="topbar">
          <div>
            <b>{casting ? '正在投屏' : '空闲'}</b>
            <span>{selected ? selected.name : '未选择电视'}</span>
          </div>
          <button
            className="btn danger small"
            type="button"
            disabled={!casting}
            onClick={() => {
              void session?.stop();
              void window.tvControl?.stopDlnaLive();
            }}
          >
            停止投屏
          </button>
        </header>
        <div className="content">
          {page === 'home' ? <HomePage /> : null}
          {page === 'devices' ? <DevicesPage /> : null}
          {page === 'mirror' ? <MirrorPage /> : null}
          {page === 'media' ? <MediaPage /> : null}
          {page === 'remote' ? <RemotePage /> : null}
          {page === 'settings' ? <SettingsPage /> : null}
        </div>
      </main>
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
