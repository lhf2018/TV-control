import type { DeviceCapabilities, TvDevice, UpnpService } from '../../shared/types';

export interface RawSighting {
  address: string;
  source: 'ssdp' | 'mdns';
  seenAt: number;
  serverHeader?: string;
  st?: string;
  usn?: string;
  location?: string;
  dialApplicationUrl?: string;
  friendlyName?: string;
  manufacturer?: string;
  modelName?: string;
  modelNumber?: string;
  udn?: string;
  deviceType?: string;
  services?: UpnpService[];
  mdnsService?: 'googlecast' | 'androidtvremote2' | 'airplay';
  mdnsPort?: number;
  txt?: Record<string, string>;
  mac?: string;
}

const BRANDS: Array<[RegExp, string]> = [
  [/samsung/i, 'Samsung'],
  [/webos|\blg\b|\blge\b/i, 'LG'],
  [/xiaomi|mitv|miio|小米/i, '小米'],
  [/hisense|海信/i, '海信'],
  [/\btcl\b/i, 'TCL'],
  [/skyworth|创维/i, '创维'],
  [/sony|bravia/i, 'Sony'],
  [/roku/i, 'Roku'],
  [/chromecast|google|nest/i, 'Google'],
  [/philips/i, 'Philips'],
  [/sharp|夏普/i, '夏普'],
  [/changhong|长虹/i, '长虹'],
  [/konka|康佳/i, '康佳'],
  [/huawei|honor|华为|荣耀/i, '华为'],
  [/mgtv|芒果/i, 'MGTV'],
  [/apple/i, 'Apple']
];

function blobOf(sighting: RawSighting): string {
  return [
    sighting.deviceType,
    sighting.manufacturer,
    sighting.friendlyName,
    sighting.modelName,
    sighting.serverHeader,
    sighting.st,
    sighting.usn,
    sighting.mdnsService,
    sighting.txt?.fn,
    sighting.txt?.md
  ]
    .filter(Boolean)
    .join(' ');
}

export function isTvLike(sighting: RawSighting): boolean {
  const blob = blobOf(sighting).toLowerCase();
  if (sighting.mdnsService) return true;
  if (blob.includes('mediarenderer')) return true;
  if (blob.includes('dial')) return true;
  if (sighting.services?.some((service) => /AVTransport|RenderingControl/i.test(service.serviceType))) return true;
  return /(samsung|lg|webos|sony|bravia|xiaomi|mitv|hisense|tcl|skyworth|roku|philips|sharp|changhong|konka|huawei|海信|小米|创维|长虹|康佳|华为|夏普)/i.test(blob);
}

function isNoise(sighting: RawSighting): boolean {
  const blob = `${sighting.deviceType ?? ''} ${sighting.serverHeader ?? ''} ${sighting.st ?? ''}`.toLowerCase();
  if (blob.includes('internetgatewaydevice')) return true;
  if (blob.includes('printer') || blob.includes('scanner')) return true;
  if (blob.includes('mediaserver') && !blob.includes('mediarenderer')) return true;
  return false;
}

function brandOf(text: string, manufacturer?: string): string {
  for (const [pattern, brand] of BRANDS) {
    if (pattern.test(text)) return brand;
  }
  const cleaned = manufacturer?.trim();
  if (!cleaned || /microsoft|windows/i.test(cleaned)) return '未识别品牌';
  return cleaned;
}

function emptyCaps(): DeviceCapabilities {
  const reason = '';
  return {
    screenMirrorNative: false,
    screenMirrorNativeReason: reason,
    browserReceiver: false,
    browserReceiverReason: reason,
    dlnaMedia: false,
    dlnaMediaReason: reason,
    dlnaLiveDesktop: false,
    dlnaLiveDesktopReason: reason,
    googleCastMedia: false,
    googleCastReason: reason,
    dial: false,
    airplay: false,
    airplayReason: reason,
    remote: false,
    remoteReason: reason,
    volume: false,
    volumeReason: reason,
    muteMode: 'none',
    power: false,
    powerReason: reason,
    hdmi: false,
    hdmiReason: reason,
    source: false,
    sourceReason: reason,
    navigation: false,
    navigationReason: reason,
    playback: false,
    playbackReason: reason,
    apps: false,
    appsReason: reason,
    status: false,
    statusReason: reason
  };
}

export function deviceFromSightings(
  sightings: RawSighting[],
  remembered: { remembered: boolean; authorized: boolean } | undefined,
  now: number
): TvDevice | null {
  const useful = sightings.filter((item) => !isNoise(item) || isTvLike(item));
  if (!useful.some(isTvLike)) return null;
  const address = useful[0]?.address;
  if (!address) return null;

  const services: UpnpService[] = [];
  const seenServices = new Set<string>();
  for (const sighting of useful) {
    for (const service of sighting.services ?? []) {
      const key = `${service.serviceType}|${service.controlURL}`;
      if (seenServices.has(key)) continue;
      seenServices.add(key);
      services.push(service);
    }
  }

  const text = useful.map(blobOf).join(' ');
  const manufacturers = useful.map((item) => item.manufacturer).filter((item): item is string => Boolean(item));
  const manufacturer = manufacturers.find((item) => !/microsoft|windows/i.test(item)) ?? manufacturers[0];
  const models = useful.map((item) => item.modelName || item.txt?.md).filter((item): item is string => Boolean(item));
  const model = models.find((item) => !/windows media player/i.test(item)) || models[0] || '未报告型号';
  const named = (value?: string) => Boolean(value && !value.includes('._') && !value.endsWith('.local'));
  const scoreName = (value: string) => {
    let score = 0;
    if (value.includes('电视')) score += 5;
    if (value.includes(address)) score -= 4;
    if (/\(\d{1,3}(?:\.\d{1,3}){3}\)/.test(value)) score -= 3;
    return score;
  };
  const friendlyNames = useful.map((item) => item.friendlyName).filter((item): item is string => named(item));
  const name = [...friendlyNames].sort((left, right) => scoreName(right) - scoreName(left))[0]
    || useful.map((item) => item.txt?.fn).find((item) => named(item))
    || `未命名设备（${address}）`;
  const brand = brandOf([manufacturer, model, name, ...useful.map((item) => item.serverHeader)].filter(Boolean).join(' '), manufacturer);
  const udn = useful.map((item) => item.udn).find(Boolean);
  const castId = useful.map((item) => item.txt?.id).find(Boolean);
  const location = useful.map((item) => item.location).find(Boolean);
  const dial = useful.map((item) => item.dialApplicationUrl).find(Boolean);
  const cast = useful.find((item) => item.mdnsService === 'googlecast' && item.mdnsPort);
  const android = useful.find((item) => item.mdnsService === 'androidtvremote2' && item.mdnsPort);
  const mac = useful.map((item) => item.mac).find(Boolean);
  const hasAv = services.some((service) => service.serviceType.includes('AVTransport'));
  const hasRc = services.some((service) => service.serviceType.includes('RenderingControl'));
  const mediaRenderer = /mediarenderer/i.test(text) || hasAv;
  const hasCast = Boolean(cast);
  const hasAndroid = Boolean(android);
  const hasAirplay = useful.some((item) => item.mdnsService === 'airplay');
  const isSamsung = brand === 'Samsung';
  const isLg = brand === 'LG';
  const isRoku = brand === 'Roku' || /roku/i.test(text);
  const castModel = useful.map((item) => item.txt?.md || item.modelName).find(Boolean) || '';
  const pureCast = hasCast && /chromecast|google nest|nest hub/i.test(castModel) && !hasAndroid && !mediaRenderer;
  const rokuLocation = isRoku ? location : undefined;

  let mirrorReason = '没有发现可用的原生桌面镜像协议。DLNA、Google Cast 默认接收器和 AirPlay 播地址都不能当成电脑桌面镜像。';
  if (mediaRenderer && !hasCast) {
    mirrorReason = '该设备声明的是 DLNA/UPnP 媒体渲染，只能播放媒体地址，不能实时镜像电脑桌面。';
  } else if (hasCast) {
    mirrorReason = 'Google Cast 默认接收器只能播放媒体 URL，不包含电脑桌面镜像。';
  } else if (hasAirplay) {
    mirrorReason = '发现了 AirPlay 服务。AirPlay 镜像需要苹果授权协议，本程序不实现该协议，因此不能把它当成桌面镜像。';
  }

  const caps = emptyCaps();
  caps.screenMirrorNative = false;
  caps.screenMirrorNativeReason = mirrorReason;
  caps.browserReceiver = true;
  caps.browserReceiverReason = pureCast
    ? '程序可以提供接收页，但 Chromecast / Nest 通常没有浏览器，打不开该页面。请改用媒体投放。'
    : '可以在电视浏览器里手动打开局域网接收页。这是网页接收，不是电视原生桌面镜像。';
  caps.dlnaMedia = Boolean(mediaRenderer && hasAv);
  caps.dlnaMediaReason = caps.dlnaMedia
    ? '设备描述里有 AVTransport，可以投放媒体地址。这不是原生桌面镜像。'
    : '没有发现 AVTransport，不能按 DLNA 投放媒体。';
  caps.dlnaLiveDesktop = caps.dlnaMedia;
  caps.dlnaLiveDesktopReason = caps.dlnaLiveDesktop
    ? '可以把电脑桌面编码成视频流，用 DLNA 直接推到电视。电视不用开浏览器。这是推流，不是原生镜像，延迟通常更高，且取决于电视是否接受直播 TS。'
    : '没有 AVTransport，不能做 DLNA 桌面直投。';
  caps.googleCastMedia = hasCast;
  caps.googleCastReason = hasCast
    ? `mDNS 公布了 Google Cast 端口 ${cast?.mdnsPort}。只能投放媒体地址，不能镜像桌面。`
    : '没有发现 _googlecast._tcp 服务。';
  caps.dial = Boolean(dial);
  caps.airplay = hasAirplay;
  caps.airplayReason = hasAirplay
    ? '只记录发现结果。不连接 AirPlay，也不把它显示成可镜像设备。'
    : '没有发现 AirPlay 服务。';

  if (hasAndroid && android?.mdnsPort === 6466) {
    caps.remote = true;
    caps.remoteProtocol = 'androidtv';
    caps.remoteReason = 'mDNS 公布了 Android TV Remote 服务。连接时电视会显示配对码，必须手动输入。';
    caps.volume = true;
    caps.volumeReason = '配对成功后可以发送音量键。';
    caps.muteMode = 'toggle';
    caps.navigation = true;
    caps.navigationReason = '配对成功后可以发送方向键。';
    caps.playback = true;
    caps.playbackReason = '配对成功后可以发送播放控制键。电视是否响应取决于当前应用。';
    caps.power = true;
    caps.powerReason = '配对成功后可以发送电源键。10 秒内不能重复发送。';
    caps.apps = true;
    caps.appsReason = '配对成功后可以发送应用链接。电视不支持时会显示失败，不会改用其他端口重试。';
    caps.source = true;
    caps.sourceReason = '可以发送电视输入键。不能保证电视一定切换 HDMI，程序也不会谎报切换结果。';
    caps.status = true;
    caps.statusReason = '只显示遥控库实际回报的音量、应用和电源状态。没有回报的项目会写明未报告。';
  } else if (isSamsung) {
    caps.remote = true;
    caps.remoteProtocol = 'samsung';
    caps.remoteReason = '识别为三星电视后使用官方本地遥控通道。电视上必须点允许，程序不会跳过确认。';
    caps.volume = true;
    caps.volumeReason = '使用三星遥控的音量键。';
    caps.muteMode = 'toggle';
    caps.navigation = true;
    caps.navigationReason = '使用三星遥控的方向键、确认、返回和主页。';
    caps.playback = true;
    caps.playbackReason = '使用三星遥控的播放控制键。';
    caps.power = true;
    caps.powerReason = '发送 KEY_POWER。电视需要处于可联网待机，并且已经允许本程序。10 秒内不能重复发送。';
    caps.source = true;
    caps.sourceReason = '只能发送信号源键，不能指定 HDMI 几。';
    caps.apps = true;
    caps.appsReason = '连接成功后读取电视返回的应用列表，不猜测应用编号。';
    caps.status = true;
    caps.statusReason = '显示电视接口实际返回的状态。没有返回的字段会标成未报告。';
  } else if (isRoku && rokuLocation) {
    caps.remote = true;
    caps.remoteProtocol = 'roku';
    caps.remoteReason = '使用发现地址上的 Roku 外部控制协议，不另猜端口。';
    caps.volume = true;
    caps.volumeReason = '使用 Roku ECP 音量键。';
    caps.muteMode = 'toggle';
    caps.navigation = true;
    caps.navigationReason = '使用 Roku ECP 方向键。';
    caps.playback = true;
    caps.playbackReason = 'Roku 的 Play 键是播放/暂停切换。快进和快退使用 Fwd / Rev。';
    caps.power = true;
    caps.powerReason = '先读取电源状态，再发送对应的 PowerOn 或 PowerOff。读不到状态时不发送。10 秒内不能重复。';
    caps.hdmi = true;
    caps.hdmiReason = 'Roku ECP 提供 InputHDMI1 到 InputHDMI3。请按实际插口选择，程序不会轮流尝试。';
    caps.apps = false;
    caps.appsReason = '当前没有接入 Roku 应用启动接口。';
    caps.status = true;
    caps.statusReason = '读取 device-info 和 media-player 里实际返回的字段。';
  } else if (hasRc || hasAv) {
    caps.remote = true;
    caps.remoteProtocol = 'dlna';
    caps.remoteReason = isLg
      ? 'LG webOS 的完整遥控需要开发者签名。本程序不使用空签名绕过校验，只使用它已经声明的 DLNA 控制。'
      : '只使用设备已经声明的 DLNA 控制服务。';
    caps.volume = hasRc;
    caps.volumeReason = hasRc ? '使用 RenderingControl 的音量与静音。' : '没有 RenderingControl，不能改音量。';
    caps.muteMode = hasRc ? 'set' : 'none';
    caps.playback = hasAv;
    caps.playbackReason = hasAv ? '使用 AVTransport 的播放、暂停、停止和快进快退。' : '没有 AVTransport，不能控制播放。';
    caps.navigation = false;
    caps.navigationReason = 'DLNA 渲染服务没有方向键。不能把媒体控制误当成电视遥控。';
    caps.status = hasRc || hasAv;
    caps.statusReason = '只显示 GetVolume / GetTransportInfo / GetPositionInfo 实际返回的值。';
    caps.power = Boolean(mac);
    caps.powerReason = mac
      ? '没有厂商开关机接口。只能对已发现地址发送一次网络唤醒，10 秒内不能重复。'
      : '没有开关机接口，也没有从系统 ARP 读到 MAC。不会扫描全网去猜地址。';
  } else if (mac) {
    caps.power = true;
    caps.powerReason = '只能发送一次网络唤醒。电视断电或未开启网络唤醒时不会开机。';
  }

  if (!caps.remote) caps.remoteReason = caps.remoteReason || '没有可用的遥控协议。';
  if (!caps.power) caps.powerReason = caps.powerReason || '没有可用的开关机协议。';
  if (!caps.hdmi) caps.hdmiReason = caps.hdmiReason || '该设备没有声明可指定 HDMI 端口的官方控制接口。';
  if (!caps.source) caps.sourceReason = caps.sourceReason || '没有可用的信号源键。';
  if (!caps.navigation) caps.navigationReason = caps.navigationReason || '没有可用的方向键协议。';
  if (!caps.apps) caps.appsReason = caps.appsReason || '设备发现信息里没有可用的应用启动接口。';
  if (!caps.volume) caps.volumeReason = caps.volumeReason || '没有可用的音量控制接口。';
  if (!caps.playback) caps.playbackReason = caps.playbackReason || '没有可用的播放控制接口。';
  if (!caps.status) caps.statusReason = '没有可读取状态的协议，不会显示编造的音量或进度。';
  if (hasAndroid && android && android.mdnsPort !== 6466) {
    caps.remote = false;
    caps.remoteProtocol = undefined;
    caps.remoteReason = `发现了 Android TV 遥控端口 ${android.mdnsPort}，不是文档中的 6466。配对端口未知，因此不发起连接。`;
    caps.navigation = false;
    caps.navigationReason = caps.remoteReason;
    caps.volume = false;
    caps.volumeReason = caps.remoteReason;
    caps.power = Boolean(mac);
    caps.apps = false;
    caps.appsReason = caps.remoteReason;
  }

  const sources = Array.from(new Set(useful.map((item) => item.source)));
  const via = sources.map((item) => (item === 'ssdp' ? 'SSDP/UPnP' : 'mDNS')).join(' + ');
  const aliases = [udn ? `udn:${udn}` : '', castId ? `cast:${castId}` : '', `addr:${address}`].filter(Boolean);
  const id = udn ? `udn:${udn}` : castId ? `cast:${castId}` : `addr:${address}`;
  return {
    id,
    aliases,
    name,
    brand,
    model,
    address,
    location,
    sources,
    discoveryDetail: `通过 ${via} 发现`,
    capabilities: caps,
    upnpServices: services,
    dialApplicationUrl: dial,
    cast: cast?.mdnsPort ? { port: cast.mdnsPort } : undefined,
    androidTv: android?.mdnsPort ? { port: android.mdnsPort } : undefined,
    mac,
    lastSeen: Math.max(...useful.map((item) => item.seenAt)),
    online: now - Math.max(...useful.map((item) => item.seenAt)) < 25_000,
    remembered: remembered?.remembered ?? false,
    authorized: remembered?.authorized ?? false
  };
}
