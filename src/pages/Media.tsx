import { useState } from 'react';
import { useApp } from '../state';

export function MediaPage() {
  const { api, selected, playlist, setPlaylist, media, setMedia } = useApp();
  const [transport, setTransport] = useState<'dlna' | 'cast'>('dlna');
  const canDlna = Boolean(selected?.capabilities.dlnaMedia);
  const canCast = Boolean(selected?.capabilities.googleCastMedia);

  async function addFiles(): Promise<void> {
    const items = await api?.pickMedia();
    if (items?.length) setPlaylist([...playlist, ...items]);
  }

  async function cast(): Promise<void> {
    if (!api || !selected) {
      setMedia({ active: false, message: '请先在首页选择一台电视。' });
      return;
    }
    const chosen = transport === 'cast' ? 'cast' : 'dlna';
    if (chosen === 'dlna' && !canDlna) {
      setMedia({ active: false, message: selected.capabilities.dlnaMediaReason });
      return;
    }
    if (chosen === 'cast' && !canCast) {
      setMedia({ active: false, message: selected.capabilities.googleCastReason });
      return;
    }
    const status = await api.castMedia({ deviceId: selected.id, transport: chosen, items: playlist });
    setMedia(status);
  }

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>媒体投放</h1>
          <p>这里投放的是视频、图片和音乐文件，不是电脑桌面。电视只声明了 DLNA 时，只能使用这一页。</p>
        </div>
      </div>
      <div className="banner warn">{selected ? `${selected.name}：${canDlna ? '可以 DLNA' : '不能 DLNA'}，${canCast ? '可以 Google Cast' : '不能 Google Cast'}。` : '还没有选择电视。'}</div>
      <div className="row">
        <button className="btn primary" type="button" onClick={() => void addFiles()}>添加文件</button>
        <div className="seg">
          <button type="button" className={transport === 'dlna' ? 'on' : ''} disabled={!canDlna} onClick={() => setTransport('dlna')}>DLNA</button>
          <button type="button" className={transport === 'cast' ? 'on' : ''} disabled={!canCast} onClick={() => setTransport('cast')}>Google Cast</button>
        </div>
        <button className="btn primary" type="button" disabled={!playlist.length} onClick={() => void cast()}>开始投放</button>
        <button className="btn ghost" type="button" onClick={() => void api?.mediaControl('play').then(setMedia)}>播放</button>
        <button className="btn ghost" type="button" onClick={() => void api?.mediaControl('pause').then(setMedia)}>暂停</button>
        <button className="btn ghost" type="button" onClick={() => void api?.mediaControl('next').then(setMedia)}>下一项</button>
        <button className="btn danger" type="button" onClick={() => void api?.mediaControl('stop').then(setMedia)}>停止</button>
      </div>
      <div className="panel">
        {playlist.length === 0 ? <div className="empty">播放列表是空的。</div> : (
          <ol className="playlist">
            {playlist.map((item, index) => (
              <li key={item.id}>
                <b>{index + 1}. {item.name}</b>
                <span>{item.kind === 'video' ? '视频' : item.kind === 'audio' ? '音乐' : '图片'} · {item.mime}</span>
                {item.warning ? <small>{item.warning}</small> : null}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="banner">{media.message}</div>
      <div className="kv">
        <div><span>电视状态</span><b>{media.transport || '未报告'}</b></div>
        <div><span>进度</span><b>{media.position || '未报告'}</b></div>
        <div><span>时长</span><b>{media.duration || '未报告'}</b></div>
        <div><span>标题</span><b>{media.title || '未报告'}</b></div>
      </div>
    </section>
  );
}
