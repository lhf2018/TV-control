import fs from 'node:fs';
import path from 'node:path';
import { desktopCapturer, screen } from 'electron';
import type { DiscoveryManager } from '../discovery/manager';
import type { LanServer } from '../server/lanServer';
import { DlnaLiveCaster, probeNvenc, readTransportHint } from './dlnaLive';
import { resolveFfmpeg } from './ffmpegPath';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runDlnaLiveTest(options: {
  discovery: DiscoveryManager;
  server: LanServer;
  root: string;
  log: (line: string) => void;
}): Promise<{ pass: boolean; file: string }> {
  await options.server.start();
  options.discovery.start();
  const deadline = Date.now() + 12_000;
  let device = options.discovery.getDevices().find((item) => item.online && item.capabilities.dlnaLiveDesktop);
  while (!device && Date.now() < deadline) {
    await sleep(500);
    device = options.discovery.getDevices().find((item) => item.online && item.capabilities.dlnaLiveDesktop);
  }
  const caster = new DlnaLiveCaster(options.discovery, options.server, options.log);
  const ffmpeg = resolveFfmpeg();
  const result: Record<string, unknown> = {
    time: new Date().toISOString(),
    pass: false,
    ffmpeg,
    device: device
      ? {
          name: device.name,
          address: device.address,
          brand: device.brand,
          model: device.model,
          dlnaLiveDesktop: device.capabilities.dlnaLiveDesktop
        }
      : null
  };
  if (!device) {
    result.message = '12 秒内没有发现支持 DLNA 桌面直投的在线设备';
  } else if (!ffmpeg.ok) {
    result.message = ffmpeg.reason;
  } else {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } });
    const sourceMeta = sources[0];
    if (!sourceMeta) {
      result.message = '没有屏幕采集源';
    } else {
      const display = screen.getAllDisplays().find((item) => String(item.id) === sourceMeta.display_id) ?? screen.getPrimaryDisplay();
      const source = {
        id: sourceMeta.id,
        name: sourceMeta.name,
        type: 'screen' as const,
        displayId: sourceMeta.display_id || null,
        thumbnail: '',
        appIcon: null,
        pixelWidth: Math.round(display.bounds.width * display.scaleFactor),
        pixelHeight: Math.round(display.bounds.height * display.scaleFactor),
        refreshRate: null
      };
      const preferNvenc = await probeNvenc(ffmpeg.path);
      const started = await caster.start(
        {
          deviceId: device.id,
          sourceId: source.id,
          width: 1280,
          height: 720,
          fps: 30,
          mode: 'balanced',
          audio: false,
          preferNvenc
        },
        source
      );
      result.start = started;
      await sleep(10_000);
      const status = caster.current();
      const transport = await readTransportHint(device);
      result.status = status;
      result.transport = transport;
      result.pass = Boolean(started.ok && status.active && (status.bytesPushed ?? 0) > 100_000);
      result.message = started.ok
        ? `已向 ${device.name} 推流 ${(status.bytesPushed ?? 0)} 字节，电视传输状态：${transport}`
        : started.message;
      await caster.stop();
    }
  }

  const dir = path.join(options.root, 'test-results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'dlna-live.json');
  fs.writeFileSync(file, JSON.stringify(result, null, 2), 'utf8');
  options.log(`DLNA 直投测试结果已写入 ${file}`);
  return { pass: Boolean(result.pass), file };
}
