import fs from 'node:fs';
import path from 'node:path';
import type { TvDevice } from '../../shared/types';

export interface StoredDevice {
  id: string;
  device: TvDevice;
  remembered: boolean;
  authorized: boolean;
  samsungToken?: string;
  androidCert?: { key: string; cert: string };
}

export class KnownStore {
  private devices = new Map<string, StoredDevice>();
  private writing: Promise<void> = Promise.resolve();

  constructor(private file: string) {
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.file)) return;
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as StoredDevice[];
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (item?.id) this.devices.set(item.id, item);
      }
    } catch {
      const bad = `${this.file}.bad`;
      try {
        fs.renameSync(this.file, bad);
      } catch {
        // 保留损坏文件，避免启动失败。
      }
      this.devices.clear();
    }
  }

  private save(): void {
    const data = JSON.stringify([...this.devices.values()], null, 2);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.writing = this.writing.then(() => fs.promises.writeFile(this.file, data, 'utf8')).catch(() => undefined);
  }

  list(): StoredDevice[] {
    return [...this.devices.values()];
  }

  get(id: string): StoredDevice | undefined {
    return this.devices.get(id);
  }

  find(device: TvDevice): StoredDevice | undefined {
    const direct = this.devices.get(device.id);
    if (direct) return direct;
    for (const stored of this.devices.values()) {
      const aliases = new Set([stored.id, ...stored.device.aliases]);
      if (device.aliases.some((alias) => aliases.has(alias)) || aliases.has(device.id)) return stored;
    }
    return undefined;
  }

  remember(device: TvDevice, patch: Partial<Pick<StoredDevice, 'samsungToken' | 'androidCert' | 'authorized'>> = {}): void {
    const previous = this.find(device);
    const id = previous?.id ?? device.id;
    this.devices.set(id, {
      id,
      device: { ...device, remembered: true, authorized: patch.authorized ?? previous?.authorized ?? false },
      remembered: true,
      authorized: patch.authorized ?? previous?.authorized ?? false,
      samsungToken: patch.samsungToken ?? previous?.samsungToken,
      androidCert: patch.androidCert ?? previous?.androidCert
    });
    this.save();
  }

  secrets(device: TvDevice): { samsungToken?: string; androidCert?: { key: string; cert: string } } {
    const stored = this.find(device);
    return { samsungToken: stored?.samsungToken, androidCert: stored?.androidCert };
  }

  clearSecret(device: TvDevice, key: 'samsungToken' | 'androidCert'): void {
    const stored = this.find(device);
    if (!stored) return;
    if (key === 'samsungToken') delete stored.samsungToken;
    else delete stored.androidCert;
    this.devices.set(stored.id, stored);
    this.save();
  }

  forget(id: string): void {
    const stored = [...this.devices.values()].find((item) => item.id === id || item.device.aliases.includes(id));
    if (!stored) {
      this.devices.delete(id);
    } else {
      this.devices.delete(stored.id);
    }
    this.save();
  }

  forgetAll(): void {
    this.devices.clear();
    this.save();
  }
}
