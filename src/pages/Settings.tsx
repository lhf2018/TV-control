import { useState } from 'react';
import { useApp } from '../state';

export function SettingsPage() {
  const { api, capabilities, logs, server } = useApp();
  const [project, setProject] = useState('');

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>设置</h1>
          <p>下面的硬件和网络信息来自这台电脑的实际查询。查不到的项目会写明未测量。</p>
        </div>
      </div>
      {!api ? <div className="banner warn">现在是浏览器里的界面预览，设备发现、采集和传输只在桌面程序里运行。</div> : null}
      <div className="kv">
        <div><span>系统</span><b>{capabilities?.os || '未测量'}</b></div>
        <div><span>处理器</span><b>{capabilities?.cpu || '未测量'}</b></div>
        <div><span>内存</span><b>{capabilities ? `${capabilities.memoryGB} GB` : '未测量'}</b></div>
        <div><span>显卡</span><b>{capabilities?.gpus.map((gpu) => `${gpu.name}${gpu.driver ? ` / ${gpu.driver}` : ''}`).join('；') || '未测量'}</b></div>
        <div><span>显示器</span><b>{capabilities?.displays.map((display) => `${display.width}×${display.height}${display.refreshRate ? ` @ ${display.refreshRate} Hz` : '，刷新率未测量'}`).join('；') || '未测量'}</b></div>
        <div><span>局域网</span><b>{capabilities?.preferredLan ? `${capabilities.preferredLan.name} ${capabilities.preferredLan.address}` : '未测量'}</b></div>
        <div><span>接收页</span><b>{server?.pageUrl || '服务未启动'}</b></div>
        <div><span>ffmpeg</span><b>{capabilities?.ffmpeg.detail || '未测量'}</b></div>
        <div><span>NVENC</span><b>{capabilities?.hardwareEncode.nvencDetail || '未测量'}</b></div>
        <div><span>编码说明</span><b>{capabilities?.hardwareEncode.note || '未测量'}</b></div>
        <div><span>无线显示</span><b>{capabilities?.miracast.detail || '未测量'}</b></div>
        <div><span>版本</span><b>{capabilities ? `应用 ${capabilities.versions.app} · Electron ${capabilities.versions.electron} · Chrome ${capabilities.versions.chrome}` : '未测量'}</b></div>
      </div>
      <div className="row">
        <button className="btn ghost" type="button" onClick={() => void api?.openSystemProject().then((result) => setProject(result.message))}>打开系统投影</button>
        <button className="btn ghost" type="button" onClick={() => void api?.forgetAllDevices()}>清除已记住的设备</button>
      </div>
      {project ? <div className="banner">{project}</div> : null}
      <div className="panel">
        <h3>安全边界</h3>
        <ul className="reason-list">
          <li>只在局域网使用，外部地址的连接会被拒绝。</li>
          <li>画面和声音不上传，也不写到磁盘。</li>
          <li>开始投屏前要选择电视，接收端还要输入连接码。</li>
          <li>不刷机、不改电视系统、不绕过配对，也不关闭防火墙。</li>
          <li>电源指令至少间隔 10 秒，并且需要确认。</li>
          <li>受保护内容保持黑屏，程序不绕过 DRM。</li>
        </ul>
      </div>
      <div className="panel">
        <h3>运行日志</h3>
        <pre className="log-box">{logs.join('\n') || '还没有日志'}</pre>
      </div>
    </section>
  );
}
