import { useRef, useState, type DragEvent } from 'react';
import { useApp } from '../state';
import type { MediaItem } from '../../shared/types';

export function MediaPage() {
  const { api, selected, playlist, setPlaylist, media, setMedia } = useApp();
  const [transport, setTransport] = useState<'dlna' | 'cast'>('dlna');
  const [dragging, setDragging] = useState(false);
  const [fileMessage, setFileMessage] = useState('');
  const dragDepth = useRef(0);
  const canDlna = Boolean(selected?.capabilities.dlnaMedia);
  const canCast = Boolean(selected?.capabilities.googleCastMedia);

  function appendFiles(items: MediaItem[]): void {
    setPlaylist((current) => {
      const paths = new Set(current.map((item) => item.path.toLowerCase()));
      return [...current, ...items.filter((item) => {
        const key = item.path.toLowerCase();
        if (paths.has(key)) return false;
        paths.add(key);
        return true;
      })];
    });
  }

  async function addFiles(): Promise<void> {
    try {
      const items = await api?.pickMedia();
      if (items?.length) {
        appendFiles(items);
        setFileMessage('文件已添加，重复文件会自动跳过。');
      }
    } catch (error) {
      setFileMessage(`添加失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function dropFiles(event: DragEvent<HTMLElement>): Promise<void> {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (!api) {
      setFileMessage('请在电视投屏桌面程序中添加文件。');
      return;
    }
    if (!files.length) {
      setFileMessage('请从 Windows 文件资源管理器拖入视频、图片或音乐文件。');
      return;
    }
    try {
      const result = await api.addDroppedMedia(files);
      appendFiles(result.items);
      setFileMessage([
        result.items.length ? '文件已添加，重复文件会自动跳过。' : '没有添加可播放的文件。',
        ...result.errors
      ].join(' '));
    } catch (error) {
      setFileMessage(`添加失败：${error instanceof Error ? error.message : String(error)}`);
    }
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
    <section
      onDragEnter={(event) => {
        event.preventDefault();
        if (event.dataTransfer.types.includes('Files')) {
          dragDepth.current += 1;
          setDragging(true);
        }
      }}
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={(event) => void dropFiles(event)}
    >
      <div className="page-head">
        <div>
          <h1>媒体投放</h1>
          <p>这里投放的是视频、图片和音乐文件，不是电脑桌面。电视只声明了 DLNA 时，只能使用这一页。</p>
        </div>
      </div>
      <div className="banner warn">{selected ? `${selected.name}：${canDlna ? '可以 DLNA' : '不能 DLNA'}，${canCast ? '可以 Google Cast' : '不能 Google Cast'}。` : '还没有选择电视。'}</div>
      <div className={`media-dropzone${dragging ? ' dragging' : ''}`}>
        <b>{dragging ? '松开鼠标，添加到播放列表' : '把视频、图片或音乐拖到这里'}</b>
        <span>支持一次拖入多个文件，也可以点击下方「添加文件」选择隐藏文件。添加后点击「开始投放」。</span>
      </div>
      {fileMessage ? <div className="banner" role="status">{fileMessage}</div> : null}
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
            {playlist.map((item) => (
              <li key={item.id}>
                <b>{item.name}</b>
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
