import { XMLParser } from 'fast-xml-parser';
import { isPrivateAddress } from '../../shared/net';
import type { UpnpService } from '../../shared/types';
import { didlLite, soapFault, xmlEscape, xmlTag } from '../../shared/upnp';

const actionCache = new Map<string, string[]>();

async function readActions(service: UpnpService): Promise<string[] | null> {
  if (!service.scpdURL) return null;
  const cached = actionCache.get(service.scpdURL);
  if (cached) return cached;
  let hostname = '';
  try {
    hostname = new URL(service.scpdURL).hostname;
  } catch {
    return null;
  }
  if (!isPrivateAddress(hostname)) return null;
  try {
    const response = await fetch(service.scpdURL, { signal: AbortSignal.timeout(4000) });
    const text = await response.text();
    if (!response.ok || text.length > 1_000_000) return null;
    const parser = new XMLParser({ removeNSPrefix: true });
    const parsed = parser.parse(text) as { scpd?: { actionList?: { action?: { name?: string } | Array<{ name?: string }> } } };
    const raw = parsed.scpd?.actionList?.action;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const names = list.map((item) => item.name).filter((name): name is string => Boolean(name));
    actionCache.set(service.scpdURL, names);
    return names;
  } catch {
    return null;
  }
}

async function soap(service: UpnpService, action: string, inner: string): Promise<string> {
  const actions = await readActions(service);
  if (actions && !actions.includes(action)) {
    throw new Error(`设备的服务描述没有列出 ${action}，没有发送该指令。`);
  }
  const endpoint = new URL(service.controlURL);
  if (!isPrivateAddress(endpoint.hostname)) throw new Error('控制地址不在局域网内，已拒绝');
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    '<s:Body>' +
    `<u:${action} xmlns:u="${xmlEscape(service.serviceType)}">${inner}</u:${action}>` +
    '</s:Body></s:Envelope>';
  const response = await fetch(service.controlURL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${service.serviceType}#${action}"`
    },
    body,
    signal: AbortSignal.timeout(8000)
  });
  const text = await response.text();
  if (text.length > 1_000_000) throw new Error('电视返回的数据过大');
  const fault = soapFault(text);
  if (!response.ok || fault) throw new Error(fault || `SOAP ${action} 失败（HTTP ${response.status}）`);
  return text;
}

function upnpClass(mime: string): string {
  if (mime.startsWith('image/')) return 'object.item.imageItem.photo';
  if (mime.startsWith('audio/')) return 'object.item.audioItem.musicTrack';
  return 'object.item.videoItem';
}

export function findService(services: UpnpService[], token: string): UpnpService | undefined {
  return services.find((service) => service.serviceType.includes(token));
}

export async function setAvTransportUri(service: UpnpService, mediaUrl: string, title: string, mime: string): Promise<void> {
  const metadata = didlLite(title, mediaUrl, mime, upnpClass(mime));
  await soap(
    service,
    'SetAVTransportURI',
    `<InstanceID>0</InstanceID><CurrentURI>${xmlEscape(mediaUrl)}</CurrentURI><CurrentURIMetaData>${metadata}</CurrentURIMetaData>`
  );
}

export async function playTransport(service: UpnpService): Promise<void> {
  await soap(service, 'Play', '<InstanceID>0</InstanceID><Speed>1</Speed>');
}

export async function pauseTransport(service: UpnpService): Promise<void> {
  await soap(service, 'Pause', '<InstanceID>0</InstanceID>');
}

export async function stopTransport(service: UpnpService): Promise<void> {
  await soap(service, 'Stop', '<InstanceID>0</InstanceID>');
}

export async function seekTransport(service: UpnpService, target: string): Promise<void> {
  await soap(service, 'Seek', `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${xmlEscape(target)}</Target>`);
}

export async function transportInfo(service: UpnpService): Promise<{ state?: string; status?: string }> {
  const xml = await soap(service, 'GetTransportInfo', '<InstanceID>0</InstanceID>');
  return { state: xmlTag(xml, 'CurrentTransportState') ?? undefined, status: xmlTag(xml, 'CurrentTransportStatus') ?? undefined };
}

export async function positionInfo(service: UpnpService): Promise<{ position?: string; duration?: string }> {
  const xml = await soap(service, 'GetPositionInfo', '<InstanceID>0</InstanceID>');
  return { position: xmlTag(xml, 'RelTime') ?? undefined, duration: xmlTag(xml, 'TrackDuration') ?? undefined };
}

export async function getVolume(service: UpnpService): Promise<number> {
  const xml = await soap(service, 'GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
  const value = Number(xmlTag(xml, 'CurrentVolume'));
  if (!Number.isFinite(value)) throw new Error('电视没有返回当前音量');
  return value;
}

export async function setVolume(service: UpnpService, volume: number): Promise<void> {
  const desired = Math.max(0, Math.min(100, Math.round(volume)));
  await soap(service, 'SetVolume', `<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>${desired}</DesiredVolume>`);
}

export async function setMute(service: UpnpService, mute: boolean): Promise<void> {
  await soap(service, 'SetMute', `<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredMute>${mute ? 1 : 0}</DesiredMute>`);
}

export async function getMute(service: UpnpService): Promise<boolean> {
  const xml = await soap(service, 'GetMute', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
  const value = xmlTag(xml, 'CurrentMute');
  if (value === null) throw new Error('电视没有返回静音状态');
  return value === '1' || value.toLowerCase() === 'true';
}

export function formatRelTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

export function parseRelTime(value: string | undefined): number | null {
  if (!value || !/^\d+:\d{2}:\d{2}$/.test(value)) return null;
  const [hours, minutes, seconds] = value.split(':').map(Number);
  if ([hours, minutes, seconds].some((part) => Number.isNaN(part))) return null;
  return hours * 3600 + minutes * 60 + seconds;
}
