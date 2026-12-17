import os from 'node:os';
import { execFile } from 'node:child_process';
import { isPrivateAddress, parseIPv4 } from '../../shared/net';
import type { TvDevice } from '../../shared/types';
import { fetchDeviceXml } from './description';
import { deviceFromSightings, isTvLike, type RawSighting } from './classify';
import { MdnsBrowser } from './mdnsBrowser';
import { SsdpBrowser } from './ssdp';
import type { KnownStore } from '../store/knownDevices';

function lanAddresses(): string[] {
  const addresses: string[] = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      const ipv4 = entry.family === 'IPv4' || (entry.family as unknown) === 4;
      if (ipv4 && !entry.internal && isPrivateAddress(entry.address) && !entry.address.startsWith('169.254.')) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

function lookupMac(ip: string): Promise<string | null> {
  if (!parseIPv4(ip) || !isPrivateAddress(ip)) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('arp', ['-a', ip], { timeout: 3000, windowsHide: true }, (error, stdout) => {
      if (error) {
        resolve(null);
        return;
      }
      const match = String(stdout).match(/([0-9a-f]{2}[-:]){5}[0-9a-f]{2}/i);
      resolve(match ? match[0].replace(/-/g, ':').toLowerCase() : null);
    });
  });
}

export class DiscoveryManager {
  private sightings = new Map<string, RawSighting>();
  private devices: TvDevice[] = [];
  private listeners = new Set<(devices: TvDevice[]) => void>();
  private ssdp: SsdpBrowser;
  private mdns: MdnsBrowser;
  private rebuildTimer: NodeJS.Timeout | null = null;
  private offlineTimer: NodeJS.Timeout | null = null;
  private fetching = new Set<string>();
  private macTried = new Set<string>();
  private running = false;

  constructor(
    private log: (line: string) => void,
    private store: KnownStore
  ) {
    this.ssdp = new SsdpBrowser(
      (item) => this.ingestSsdp(item),
      (message) => this.log(message)
    );
    this.mdns = new MdnsBrowser(
      (service) => this.ingestMdns(service),
      (message) => this.log(message)
    );
  }

  onChange(listener: (devices: TvDevice[]) => void): void {
    this.listeners.add(listener);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const addresses = lanAddresses();
    this.log(addresses.length ? `开始搜索，优先网卡 ${addresses.join('、')}` : '没有可用的局域网 IPv4，仍会尝试默认路由');
    this.ssdp.start(addresses);
    this.mdns.start(addresses[0]);
    this.offlineTimer = setInterval(() => this.rebuild(), 5000);
    this.rebuild();
  }

  stop(): void {
    this.running = false;
    this.ssdp.stop();
    this.mdns.stop();
    if (this.offlineTimer) clearInterval(this.offlineTimer);
    this.offlineTimer = null;
  }

  getDevices(): TvDevice[] {
    return this.devices;
  }

  get(id: string): TvDevice | undefined {
    return this.devices.find((device) => device.id === id || device.aliases.includes(id));
  }

  remember(id: string): void {
    const device = this.get(id);
    if (!device) return;
    this.store.remember(device);
    this.rebuild();
  }

  forget(id: string): void {
    this.store.forget(id);
    this.rebuild();
  }

  forgetAll(): void {
    this.store.forgetAll();
    this.rebuild();
  }

  private ingestSsdp(item: {
    address: string;
    location?: string;
    st?: string;
    usn?: string;
    server?: string;
    nts?: string;
    dialApplicationUrl?: string;
  }): void {
    if (item.nts === 'ssdp:byebye' && item.usn) {
      for (const [key, sighting] of this.sightings) {
        if (sighting.usn === item.usn) this.sightings.delete(key);
      }
      this.schedule();
      return;
    }
    const key = `ssdp:${item.address}:${item.usn || item.location || item.st || 'root'}`;
    const previous = this.sightings.get(key);
    const sighting: RawSighting = {
      address: item.address,
      source: 'ssdp',
      seenAt: Date.now(),
      serverHeader: item.server,
      st: item.st,
      usn: item.usn,
      location: item.location,
      dialApplicationUrl: item.dialApplicationUrl,
      friendlyName: previous?.friendlyName,
      manufacturer: previous?.manufacturer,
      modelName: previous?.modelName,
      modelNumber: previous?.modelNumber,
      udn: previous?.udn,
      deviceType: previous?.deviceType,
      services: previous?.services,
      mac: previous?.mac
    };
    this.sightings.set(key, sighting);
    this.schedule();
    if (item.location && !this.fetching.has(item.location)) void this.enrich(key, item.location);
  }

  private async enrich(key: string, location: string): Promise<void> {
    this.fetching.add(location);
    const parsed = await fetchDeviceXml(location);
    this.fetching.delete(location);
    const current = this.sightings.get(key);
    if (!current) return;
    if ('error' in parsed) {
      this.log(`${current.address} 的设备描述没有读到：${parsed.error}`);
      return;
    }
    current.friendlyName = parsed.friendlyName ?? current.friendlyName;
    current.manufacturer = parsed.manufacturer ?? current.manufacturer;
    current.modelName = parsed.modelName ?? current.modelName;
    current.modelNumber = parsed.modelNumber ?? current.modelNumber;
    current.udn = parsed.udn ?? current.udn;
    current.deviceType = parsed.deviceType ?? current.deviceType;
    current.services = parsed.services;
    current.seenAt = Date.now();
    this.sightings.set(key, current);
    if (isTvLike(current)) {
      this.log(`发现 ${current.friendlyName || '未命名设备'}（${current.address}）`);
      void this.attachMac(current.address);
    }
    this.schedule();
  }

  private ingestMdns(service: { service: RawSighting['mdnsService']; name: string; port: number; address: string; txt: Record<string, string> }): void {
    if (!service.service || !isPrivateAddress(service.address)) return;
    const key = `mdns:${service.address}:${service.service}`;
    this.sightings.set(key, {
      address: service.address,
      source: 'mdns',
      seenAt: Date.now(),
      friendlyName: service.txt.fn || service.name,
      modelName: service.txt.md,
      mdnsService: service.service,
      mdnsPort: service.port,
      txt: service.txt,
      mac: this.sightings.get(key)?.mac
    });
    this.log(`mDNS 发现 ${service.txt.fn || service.name}（${service.address}，${service.service}）`);
    void this.attachMac(service.address);
    this.schedule();
  }

  private async attachMac(ip: string): Promise<void> {
    if (this.macTried.has(ip)) return;
    this.macTried.add(ip);
    const mac = await lookupMac(ip);
    if (!mac) return;
    for (const sighting of this.sightings.values()) {
      if (sighting.address === ip) sighting.mac = mac;
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.rebuildTimer) return;
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = null;
      this.rebuild();
    }, 200);
  }

  private rebuild(): void {
    const now = Date.now();
    const grouped = new Map<string, RawSighting[]>();
    for (const sighting of this.sightings.values()) {
      const list = grouped.get(sighting.address) ?? [];
      list.push(sighting);
      grouped.set(sighting.address, list);
    }
    const live: TvDevice[] = [];
    for (const list of grouped.values()) {
      const newest = Math.max(...list.map((item) => item.seenAt));
      if (now - newest > 5 * 60_000) continue;
      const draft = deviceFromSightings(list, undefined, now);
      if (!draft) continue;
      const stored = this.store.find(draft);
      live.push({
        ...draft,
        remembered: stored?.remembered ?? false,
        authorized: stored?.authorized ?? false
      });
    }
    const seen = new Set(live.map((device) => device.id));
    for (const stored of this.store.list()) {
      if (!stored.remembered || seen.has(stored.id) || live.some((device) => device.aliases.includes(stored.id))) continue;
      live.push({ ...stored.device, online: false, remembered: true, authorized: stored.authorized, lastSeen: stored.device.lastSeen });
    }
    live.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.authorized !== b.authorized) return a.authorized ? -1 : 1;
      if (a.remembered !== b.remembered) return a.remembered ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    this.devices = live.slice(0, 100);
    if (live.length > 100) this.log('已达到 100 台设备上限，多出的设备没有加入列表');
    for (const listener of this.listeners) listener(this.devices);
  }
}
