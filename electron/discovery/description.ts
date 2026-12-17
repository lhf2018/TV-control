import { XMLParser } from 'fast-xml-parser';
import { isPrivateAddress } from '../../shared/net';
import type { UpnpService } from '../../shared/types';
import { resolveUpnpUrl } from '../../shared/upnp';

export interface ParsedDeviceXml {
  friendlyName?: string;
  manufacturer?: string;
  modelName?: string;
  modelNumber?: string;
  udn?: string;
  deviceType?: string;
  urlBase?: string;
  services: UpnpService[];
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function flattenDevices(devices: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const device of devices) {
    out.push(device);
    const children = asArray(
      (device.deviceList as { device?: Record<string, unknown> | Array<Record<string, unknown>> } | undefined)?.device
    );
    out.push(...flattenDevices(children));
  }
  return out;
}

export function parseDeviceXml(xml: string, location: string): ParsedDeviceXml | null {
  const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    isArray: (name) => name === 'service' || name === 'device'
  });
  const parsed = parser.parse(xml) as Record<string, unknown>;
  const root = (parsed.root ?? parsed) as Record<string, unknown>;
  const top = asArray(root.device as Record<string, unknown> | Array<Record<string, unknown>> | undefined);
  if (!top.length) return null;
  const devices = flattenDevices(top);
  const urlBase = typeof root.URLBase === 'string' ? root.URLBase : undefined;
  const services: UpnpService[] = [];
  for (const device of devices) {
    const list = asArray(
      (device.serviceList as { service?: Record<string, unknown> | Array<Record<string, unknown>> } | undefined)?.service
    );
    for (const service of list) {
      const serviceType = String(service.serviceType ?? '');
      const control = String(service.controlURL ?? '');
      if (!serviceType || !control) continue;
      const scpd = service.SCPDURL ? String(service.SCPDURL) : undefined;
      services.push({
        serviceType,
        serviceId: service.serviceId ? String(service.serviceId) : undefined,
        controlURL: resolveUpnpUrl(location, control, urlBase),
        scpdURL: scpd ? resolveUpnpUrl(location, scpd, urlBase) : undefined
      });
    }
  }
  const renderer = devices.find((device) => String(device.deviceType ?? '').includes('MediaRenderer'));
  const primary = renderer ?? devices[0];
  return {
    friendlyName: primary.friendlyName ? String(primary.friendlyName) : undefined,
    manufacturer: primary.manufacturer ? String(primary.manufacturer) : undefined,
    modelName: primary.modelName ? String(primary.modelName) : undefined,
    modelNumber: primary.modelNumber ? String(primary.modelNumber) : undefined,
    udn: primary.UDN ? String(primary.UDN) : undefined,
    deviceType: primary.deviceType ? String(primary.deviceType) : undefined,
    urlBase,
    services
  };
}

export async function fetchDeviceXml(location: string): Promise<ParsedDeviceXml | { error: string }> {
  let hostname = '';
  try {
    hostname = new URL(location).hostname;
  } catch {
    return { error: '设备描述地址无效' };
  }
  if (!isPrivateAddress(hostname)) return { error: '设备描述不在局域网内，已拒绝' };
  try {
    const response = await fetch(location, {
      signal: AbortSignal.timeout(4000),
      headers: { 'User-Agent': 'tv-control/1.0 UPnP/1.1' }
    });
    const text = await response.text();
    if (text.length > 1_000_000) return { error: '设备描述过大，已忽略' };
    if (!response.ok) return { error: `读取设备描述失败（HTTP ${response.status}）` };
    const parsed = parseDeviceXml(text, location);
    if (!parsed) return { error: '设备描述里没有 device 节点' };
    return parsed;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/certificate|UNABLE_TO_VERIFY/i.test(message)) {
      return { error: '设备描述使用了不受信任的 HTTPS 证书，已拒绝，没有关闭证书校验' };
    }
    return { error: `读取设备描述失败：${message}` };
  }
}
