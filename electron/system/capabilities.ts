import os from 'node:os';
import { app, screen } from 'electron';
import type { DisplayInfo, SystemCapabilities } from '../../shared/types';
import { isPrivateAddress } from '../../shared/net';
import { runFile } from './exec';

function lanInterfaces(): SystemCapabilities['lanInterfaces'] {
  const out: SystemCapabilities['lanInterfaces'] = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      const family = address.family === 'IPv4' || (address.family as unknown) === 4;
      if (!family || address.internal || !isPrivateAddress(address.address)) continue;
      out.push({ name, address: address.address, cidr: address.cidr ?? undefined, mac: address.mac || undefined });
    }
  }
  return out;
}

function preferred(list: SystemCapabilities['lanInterfaces']): SystemCapabilities['preferredLan'] {
  const usable = list.filter((item) => !item.address.startsWith('169.254.'));
  const pool = usable.length ? usable : list;
  const ethernet = pool.find((item) => /以太网|ethernet/i.test(item.name));
  const chosen = ethernet ?? pool[0];
  return chosen ? { name: chosen.name, address: chosen.address } : null;
}

export async function getSystemCapabilities(): Promise<SystemCapabilities> {
  const gpuFeatures = app.getGPUFeatureStatus();
  let gpuInfo: { gpuDevice?: Array<{ vendorId?: number; deviceId?: number; driverVendor?: string; driverVersion?: string }> } = {};
  try {
    gpuInfo = (await app.getGPUInfo('complete')) as typeof gpuInfo;
  } catch {
    gpuInfo = {};
  }

  const displays: DisplayInfo[] = screen.getAllDisplays().map((display) => ({
    id: String(display.id),
    width: Math.round(display.bounds.width * display.scaleFactor),
    height: Math.round(display.bounds.height * display.scaleFactor),
    scaleFactor: display.scaleFactor,
    refreshRate: null,
    internal: display.internal,
    bounds: display.bounds
  }));

  const video = await runFile('powershell.exe', [
    '-NoProfile',
    '-Command',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion, CurrentHorizontalResolution, CurrentVerticalResolution, CurrentRefreshRate | ConvertTo-Json -Compress'
  ]);
  const gpus: SystemCapabilities['gpus'] = [];
  if (video.ok && video.stdout.trim()) {
    try {
      const parsed = JSON.parse(video.stdout);
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      for (const row of rows) {
        if (!row?.Name) continue;
        gpus.push({ name: String(row.Name), driver: row.DriverVersion ? String(row.DriverVersion) : undefined });
        const width = Number(row.CurrentHorizontalResolution);
        const height = Number(row.CurrentVerticalResolution);
        const refresh = Number(row.CurrentRefreshRate);
        if (width > 0 && height > 0 && refresh > 0) {
          const match = displays.find((display) => display.width === width && display.height === height);
          if (match) match.refreshRate = refresh;
          else if (displays[0] && displays[0].refreshRate === null) displays[0].refreshRate = refresh;
        }
      }
    } catch {
      // 保持空列表，后面会写明未测到。
    }
  }
  if (!gpus.length) {
    for (const device of gpuInfo.gpuDevice ?? []) {
      const vendor = device.driverVendor || `vendor ${device.vendorId ?? ''}`;
      gpus.push({ name: vendor, driver: device.driverVersion });
    }
  }

  const osCaption = await runFile('powershell.exe', [
    '-NoProfile',
    '-Command',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; (Get-CimInstance Win32_OperatingSystem).Caption'
  ]);

  const { resolveFfmpeg } = await import('../mirror/ffmpegPath');
  const bundled = resolveFfmpeg();
  const systemFfmpeg = bundled.ok ? null : await runFile('where.exe', ['ffmpeg']);
  const exe = bundled.ok ? bundled.path : systemFfmpeg?.ok ? systemFfmpeg.stdout.split(/\r?\n/).find(Boolean)?.trim() : undefined;
  let ffmpeg: SystemCapabilities['ffmpeg'] = {
    installed: false,
    encoders: [],
    detail: '没有可用的 ffmpeg。DLNA 桌面直投需要 tools/ffmpeg 里的 ffmpeg.exe。'
  };
  if (exe) {
    const encoders = await runFile(exe, ['-hide_banner', '-encoders']);
    const found = encoders.ok
      ? encoders.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => /nvenc|qsv|amf|h264|hevc/i.test(line))
      : [];
    ffmpeg = {
      installed: true,
      path: exe,
      encoders: found,
      detail: bundled.ok
        ? `使用 ${bundled.source} 的 ffmpeg。DLNA 桌面直投依赖它。`
        : encoders.ok
          ? '已读取本机 ffmpeg 编码器列表。'
          : `ffmpeg 存在，但读取编码器失败：${encoders.error}`
    };
  }

  const nvidia = await runFile('nvidia-smi', [
    '--query-gpu=name,driver_version,encoder.stats.sessionCount,utilization.encoder',
    '--format=csv,noheader'
  ]);
  const names = gpus.map((gpu) => gpu.name).join(' ');
  const hardwareEncode: SystemCapabilities['hardwareEncode'] = {
    nvencPresent: nvidia.ok ? true : null,
    nvencDetail: nvidia.ok
      ? `nvidia-smi 可以读取编码器统计：${nvidia.stdout.trim()}。这只说明驱动暴露了 NVENC 统计，不代表当前投屏已经在用它。`
      : `没有测到 NVENC 统计：${nvidia.error}`,
    qsvLikely: /intel/i.test(names) && !/nvidia/i.test(names),
    amfLikely: /amd|radeon/i.test(names),
    note: '实际编码器以投屏统计里的“编码实现”为准。统计里没有该字段时会显示未测量。'
  };

  const wlan = await runFile('netsh', ['wlan', 'show', 'drivers']);
  let miracast: SystemCapabilities['miracast'];
  if (!wlan.ok) {
    miracast = {
      supported: null,
      detail: '没有拿到无线网卡信息，不能把 Miracast 标成可用。这台电脑当前通过以太网联网，无线显示需要 Wi-Fi Direct。'
    };
  } else if (/无线显示器支持\s*[:：]\s*是|Wireless Display Supported\s*:\s*Yes/i.test(wlan.stdout)) {
    miracast = { supported: true, detail: '无线网卡声明支持无线显示。可打开系统投影界面，本程序不重写 Miracast 协议。' };
  } else if (/无线显示器支持\s*[:：]\s*否|Wireless Display Supported\s*:\s*No/i.test(wlan.stdout)) {
    miracast = { supported: false, detail: '无线网卡声明不支持无线显示。' };
  } else if (/没有|no wireless|接口/i.test(wlan.stdout) || wlan.stdout.trim().length < 20) {
    miracast = {
      supported: false,
      detail: '没有可用的无线网卡。Miracast 不能在纯有线网络上使用。桌面镜像请用局域网接收页。'
    };
  } else {
    miracast = { supported: null, detail: '网卡查询没有给出明确的无线显示结论，因此不把它标成支持。' };
  }

  const interfaces = lanInterfaces();
  return {
    os: osCaption.ok && osCaption.stdout.trim() ? osCaption.stdout.trim() : `Windows ${os.release()}`,
    arch: os.arch(),
    cpu: os.cpus()[0]?.model || '未报告',
    memoryGB: Math.round((os.totalmem() / 1024 / 1024 / 1024) * 10) / 10,
    versions: {
      app: app.getVersion(),
      electron: process.versions.electron ?? '',
      chrome: process.versions.chrome ?? '',
      node: process.versions.node
    },
    gpus: gpus.length ? gpus : [{ name: '未测到显卡名称' }],
    displays,
    lanInterfaces: interfaces,
    preferredLan: preferred(interfaces),
    ffmpeg,
    hardwareEncode,
    miracast,
    gpuFeatures: gpuFeatures as unknown as Record<string, string>
  };
}

export async function encoderSnapshot(): Promise<{ ok: boolean; text: string }> {
  const result = await runFile('nvidia-smi', ['-q', '-d', 'ENCODER']);
  if (!result.ok) return { ok: false, text: result.error };
  return { ok: true, text: result.stdout.slice(0, 4000) };
}
