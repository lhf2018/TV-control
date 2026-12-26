import { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, Menu, nativeImage, screen, session, Tray } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { LAN_PORT } from '../shared/constants';
import type { MediaItem } from '../shared/types';
import { DiscoveryManager } from './discovery/manager';
import { describeFile, MediaController } from './media/controller';
import { DlnaLiveCaster, probeNvenc } from './mirror/dlnaLive';
import { runDlnaLiveTest } from './mirror/dlnaLiveTest';
import { resolveFfmpeg } from './mirror/ffmpegPath';
import { RemoteManager } from './remote/manager';
import { LanServer } from './server/lanServer';
import { KnownStore } from './store/knownDevices';
import { encoderSnapshot, getSystemCapabilities } from './system/capabilities';
import { runFile } from './system/exec';
import type { QualityMode } from '../shared/constants';

const selfTest = process.argv.includes('--self-test') || process.env.TV_CONTROL_SELF_TEST === '1';
const dlnaLiveTest = process.argv.includes('--dlna-live-test') || process.env.TV_CONTROL_DLNA_LIVE_TEST === '1';
let mainWindow: BrowserWindow | null = null;
let simulator: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let mirroring = false;
let toldTray = false;
const logs: string[] = [];
let pendingCapture: { sourceId: string; audio: boolean } | null = null;

let store: KnownStore | null = null;
let discovery: DiscoveryManager | null = null;
let server: LanServer | null = null;
let media: MediaController | null = null;
let remote: RemoteManager | null = null;
let dlnaLive: DlnaLiveCaster | null = null;

function log(line: string): void {
  const text = `${new Date().toLocaleTimeString('zh-CN', { hour12: false })} ${line}`;
  logs.push(text);
  if (logs.length > 200) logs.shift();
  console.log(text);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('log', text);
}

function iconFile(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'icon.png');
  const root = process.env.TV_CONTROL_ROOT || path.join(__dirname, '..');
  const trayIcon = path.join(root, 'build', 'tray.png');
  return fs.existsSync(trayIcon) ? trayIcon : path.join(root, 'build', 'icon.png');
}

function sendDevices(): void {
  if (mainWindow && !mainWindow.isDestroyed() && discovery) mainWindow.webContents.send('devices:update', discovery.getDevices());
}

function initServices(): void {
  store = new KnownStore(path.join(app.getPath('userData'), 'known-devices.json'));
  discovery = new DiscoveryManager((line) => log(line), store);
  server = new LanServer((line) => log(line), path.join(app.getAppPath(), 'dist'));
  media = new MediaController(discovery, server, (line) => log(line));
  remote = new RemoteManager(discovery, store, (line) => log(line));
  dlnaLive = new DlnaLiveCaster(discovery, server, (line) => log(line));
  remote.bindLiveCaster(dlnaLive);
  discovery.onChange(() => sendDevices());
  media.onStatus((status) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('media:status', status);
  });
  remote.onEvent((event) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('remote:event', event);
  });
  dlnaLive.onStatus((status) => {
    mirroring = status.active;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('dlna-live:status', status);
  });
}

function ownUrl(url: string): boolean {
  const dev = process.env.TV_CONTROL_DEV_SERVER;
  if (dev && url.startsWith(dev)) return true;
  if (url.startsWith(`http://127.0.0.1:${LAN_PORT}/app`)) return true;
  return false;
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1100,
    minHeight: 720,
    title: '电视投屏',
    backgroundColor: '#07090f',
    autoHideMenuBar: true,
    icon: iconFile(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  mainWindow.webContents.setBackgroundThrottling(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!ownUrl(url)) event.preventDefault();
  });
  mainWindow.on('close', (event) => {
    if (isQuitting || selfTest) return;
    event.preventDefault();
    mainWindow?.hide();
    if (mirroring && !toldTray) {
      toldTray = true;
      tray?.displayBalloon({ title: '电视投屏', content: '投屏仍在后台运行，可从托盘图标停止。' });
    }
  });
  const dev = process.env.TV_CONTROL_DEV_SERVER;
  if (dev) void mainWindow.loadURL(dev);
  else void mainWindow.loadURL(`http://127.0.0.1:${LAN_PORT}/app/`);
}

function createTray(): void {
  const image = nativeImage.createFromPath(iconFile());
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
  tray.setToolTip('电视投屏');
  const menu = Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => mainWindow?.show() },
    {
      label: '停止投屏',
      click: () => mainWindow?.webContents.send('mirror:stop-request')
    },
    {
      label: '退出',
      click: () => {
        isQuitting = true;
        mainWindow?.webContents.send('mirror:stop-request');
        setTimeout(() => app.quit(), 400);
      }
    }
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', () => mainWindow?.show());
}

function openSimulator(code: string): void {
  const url = `http://127.0.0.1:${LAN_PORT}/#c=${code}`;
  if (simulator && !simulator.isDestroyed()) {
    simulator.show();
    void simulator.loadURL(url);
    return;
  }
  simulator = new BrowserWindow({
    width: 1280,
    height: 720,
    title: '模拟电视接收端',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  simulator.on('closed', () => {
    simulator = null;
  });
  void simulator.loadURL(url);
}

function registerIpc(): void {
  if (!discovery || !server || !media || !remote || !dlnaLive) throw new Error('服务还没有启动');
  const discoveryService = discovery;
  const lan = server;
  const mediaController = media;
  const remoteControl = remote;
  const liveCaster = dlnaLive;
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:launch', () => ({ selfTest }));
  ipcMain.handle('app:copy', (_event, text: string) => {
    clipboard.writeText(String(text).slice(0, 2000));
  });
  ipcMain.handle('system:capabilities', () => getSystemCapabilities());
  ipcMain.handle('system:usage', async () => {
    const cpu = process.getCPUUsage();
    const memory = await process.getProcessMemoryInfo();
    return { cpuPercent: cpu.percentCPUUsage, memoryMB: memory.private / 1024 };
  });
  ipcMain.handle('system:encoder-snapshot', () => encoderSnapshot());
  ipcMain.handle('system:project', async () => {
    const caps = await getSystemCapabilities();
    if (caps.miracast.supported === false) return { ok: false, message: caps.miracast.detail };
    const result = await runFile('powershell.exe', ['-NoProfile', '-Command', 'Start-Process "ms-settings:project"']);
    return result.ok
      ? { ok: true, message: '已打开 Windows 投影设置。无线显示由系统完成配对，本程序不接管，也不会把它写进设备列表。' }
      : { ok: false, message: result.error };
  });
  ipcMain.handle('discovery:start', () => discoveryService.start());
  ipcMain.handle('discovery:stop', () => discoveryService.stop());
  ipcMain.handle('discovery:get', () => discoveryService.getDevices());
  ipcMain.handle('devices:remember', (_event, id: string) => discoveryService.remember(String(id)));
  ipcMain.handle('devices:forget', (_event, id: string) => discoveryService.forget(String(id)));
  ipcMain.handle('devices:forget-all', () => discoveryService.forgetAll());
  ipcMain.handle('log:get', () => logs);
  ipcMain.handle('capture:sources', async () => {
    const displays = screen.getAllDisplays();
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: true
    });
    return sources
      .filter((source) => source.name !== '电视投屏' && source.name !== '模拟电视接收端')
      .map((source) => {
        const display = displays.find((item) => String(item.id) === source.display_id);
        return {
          id: source.id,
          name: source.name,
          type: source.id.startsWith('screen:') ? 'screen' : 'window',
          displayId: source.display_id || null,
          thumbnail: source.thumbnail.isEmpty() ? '' : source.thumbnail.toDataURL(),
          appIcon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
          pixelWidth: display ? Math.round(display.bounds.width * display.scaleFactor) : null,
          pixelHeight: display ? Math.round(display.bounds.height * display.scaleFactor) : null,
          refreshRate: null
        };
      });
  });
  ipcMain.handle('capture:prepare', (_event, payload: { sourceId: string; audio: boolean }) => {
    pendingCapture = { sourceId: String(payload.sourceId), audio: Boolean(payload.audio) };
  });
  ipcMain.handle('server:info', async () => {
    await lan.start();
    return lan.info();
  });
  ipcMain.handle('server:begin-session', async (_event, deviceId?: string) => {
    await lan.start();
    await liveCaster.stop();
    if (deviceId) discoveryService.remember(String(deviceId));
    const sessionInfo = lan.beginSession();
    log('已生成新的投屏连接码');
    return sessionInfo;
  });
  ipcMain.handle('server:end-session', async () => {
    lan.endSession();
    await liveCaster.stop();
  });
  ipcMain.handle('mirror:dlna-start', async (_event, payload: {
    deviceId: string;
    sourceId: string;
    width: number;
    height: number;
    fps: number;
    mode: QualityMode;
    audio: boolean;
  }) => {
    await lan.start();
    lan.endSession();
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 1, height: 1 } });
    const sourceMeta = sources.find((item) => item.id === payload.sourceId);
    if (!sourceMeta) return { ok: false, message: '没有找到要采集的画面来源。' };
    const displays = screen.getAllDisplays();
    const display = displays.find((item) => String(item.id) === sourceMeta.display_id);
    const source = {
      id: sourceMeta.id,
      name: sourceMeta.name,
      type: (sourceMeta.id.startsWith('screen:') ? 'screen' : 'window') as 'screen' | 'window',
      displayId: sourceMeta.display_id || null,
      thumbnail: '',
      appIcon: null,
      pixelWidth: display ? Math.round(display.bounds.width * display.scaleFactor) : null,
      pixelHeight: display ? Math.round(display.bounds.height * display.scaleFactor) : null,
      refreshRate: null
    };
    const ffmpeg = resolveFfmpeg();
    const preferNvenc = ffmpeg.ok ? await probeNvenc(ffmpeg.path) : false;
    const result = await liveCaster.start({
      deviceId: String(payload.deviceId),
      sourceId: String(payload.sourceId),
      width: Number(payload.width),
      height: Number(payload.height),
      fps: Number(payload.fps),
      mode: payload.mode,
      audio: Boolean(payload.audio),
      preferNvenc
    }, source);
    mirroring = result.ok;
    return result;
  });
  ipcMain.handle('mirror:dlna-stop', async () => {
    mirroring = false;
    return liveCaster.stop();
  });
  ipcMain.handle('mirror:dlna-status', () => liveCaster.current());
  ipcMain.handle('server:simulator', () => {
    const current = lan.currentSession();
    if (!current) return { ok: false, message: '请先开始投屏。模拟接收端使用这一次的连接码，不会另外生成。' };
    openSimulator(current.code);
    return { ok: true, message: '已打开本机模拟接收端', ...current };
  });
  ipcMain.handle('server:simulator-close', () => simulator?.close());
  ipcMain.handle('media:pick', async () => {
    const dialogOptions = {
      title: '选择要投放的媒体',
      properties: ['openFile', 'multiSelections', 'showHiddenFiles'] as Array<'openFile' | 'multiSelections' | 'showHiddenFiles'>,
      filters: [{ name: '媒体', extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'mp3', 'm4a', 'aac', 'wav', 'flac'] }]
    };
    const selected = mainWindow
      ? await dialog.showOpenDialog(mainWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    if (selected.canceled) return [];
    const items: MediaItem[] = [];
    for (const file of selected.filePaths) {
      const described = describeFile(file);
      if ('error' in described) log(described.error);
      else items.push(described);
    }
    return items;
  });
  ipcMain.handle('media:add-paths', (_event, paths: unknown) => {
    if (!Array.isArray(paths) || paths.length > 500 || paths.some((file) => typeof file !== 'string' || !path.isAbsolute(file))) {
      throw new Error('请拖入本机媒体文件，每次最多添加 500 个文件。');
    }
    const items: MediaItem[] = [];
    const errors: string[] = [];
    for (const file of new Set<string>(paths)) {
      try {
        const described = describeFile(file);
        if ('error' in described) errors.push(described.error);
        else items.push(described);
      } catch {
        errors.push(`${path.basename(file)} 无法读取，请检查文件是否存在及访问权限。`);
      }
    }
    return { items, errors };
  });
  ipcMain.handle('media:cast', (_event, payload: { deviceId: string; transport: 'dlna' | 'cast'; items: MediaItem[] }) => {
    return mediaController.cast(String(payload.deviceId), payload.transport, payload.items ?? []);
  });
  ipcMain.handle('media:control', (_event, command: 'play' | 'pause' | 'stop' | 'next' | 'previous' | 'seekForward' | 'seekBack') => mediaController.control(command));
  ipcMain.handle('remote:connect', (_event, id: string) => remoteControl.connect(String(id)));
  ipcMain.handle('remote:pin', (_event, pin: string) => remoteControl.submitPin(String(pin)));
  ipcMain.handle('remote:command', (_event, command: string, extra?: { appId?: string; hdmiPort?: number; appLink?: string }) => remoteControl.command(String(command), extra));
  ipcMain.handle('remote:disconnect', () => remoteControl.disconnect());
  ipcMain.handle('tray:mirroring', (_event, active: boolean) => {
    mirroring = Boolean(active);
    tray?.setToolTip(mirroring ? '电视投屏 · 正在投屏' : '电视投屏');
  });
  ipcMain.handle('app:selftest-result', (_event, result: unknown) => {
    const text = JSON.stringify(result);
    if (text.includes('data:image') || text.length > 200_000) throw new Error('测试结果包含画面数据或过大，已拒绝写入');
    const root = process.env.TV_CONTROL_ROOT || app.getPath('userData');
    const dir = path.join(root, 'test-results');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'self-test.json');
    fs.writeFileSync(file, JSON.stringify(result, null, 2), 'utf8');
    return file;
  });
  ipcMain.handle('app:selftest-exit', (_event, code: number) => {
    isQuitting = true;
    setTimeout(() => app.exit(Number.isInteger(code) ? code : 1), 300);
  });
}

async function prepareSession(): Promise<void> {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    const allowed = ownUrl(url) && (permission === 'media' || permission === 'display-capture');
    callback(allowed);
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
    const source = sources.find((item) => item.id === pendingCapture?.sourceId) ?? sources[0];
    if (!source) {
      callback({});
      return;
    }
    callback({ video: source, audio: pendingCapture?.audio ? 'loopback' : undefined });
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => mainWindow?.show());
  app.commandLine.appendSwitch('enable-usermedia-screen-capturing');
  app.whenReady().then(async () => {
    initServices();
    process.getCPUUsage();
    app.setAppUserModelId('com.local.tvcontrol');
    registerIpc();
    await prepareSession();
    if (!server || !discovery) throw new Error('服务还没有启动');
    try {
      await server.start();
    } catch (error) {
      log(`局域网服务启动失败：${error instanceof Error ? error.message : String(error)}`);
    }
    if (dlnaLiveTest) {
      const root = process.env.TV_CONTROL_ROOT || app.getAppPath();
      try {
        const result = await runDlnaLiveTest({
          discovery,
          server,
          root,
          log
        });
        isQuitting = true;
        app.exit(result.pass ? 0 : 1);
        return;
      } catch (error) {
        log(`DLNA 直投测试失败：${error instanceof Error ? error.message : String(error)}`);
        isQuitting = true;
        app.exit(1);
        return;
      }
    }
    createWindow();
    createTray();
    discovery.start();
    app.on('activate', () => mainWindow?.show());
  });
  app.on('before-quit', () => {
    isQuitting = true;
  });
  app.on('will-quit', () => {
    discovery?.stop();
    void dlnaLive?.stop();
    void server?.stop();
  });
}
