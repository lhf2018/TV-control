import { createRequire } from 'node:module';
import { decodeTxtList } from './txt';

const require = createRequire(__filename);

export interface MdnsService {
  service: 'googlecast' | 'androidtvremote2' | 'airplay';
  name: string;
  host: string;
  port: number;
  address: string;
  txt: Record<string, string>;
}

const SERVICES = ['_googlecast._tcp.local', '_androidtvremote2._tcp.local', '_airplay._tcp.local'] as const;

type MdnsFactory = (options?: { interface?: string; reuseAddr?: boolean }) => {
  query: (packet: unknown) => void;
  on: (event: string, cb: (packet: unknown) => void) => void;
  destroy: () => void;
};

interface MdnsPacket {
  answers?: MdnsRecord[];
  additionals?: MdnsRecord[];
}

interface MdnsRecord {
  name: string;
  type: string;
  data: unknown;
}

export class MdnsBrowser {
  private mdns: ReturnType<MdnsFactory> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private instances = new Map<string, { service?: MdnsService['service']; name: string; host?: string; port?: number; txt: Record<string, string> }>();
  private addresses = new Map<string, string>();

  constructor(
    private onService: (service: MdnsService) => void,
    private onError: (message: string) => void
  ) {}

  start(address?: string): void {
    this.stop();
    let factory: MdnsFactory;
    try {
      factory = require('multicast-dns') as MdnsFactory;
    } catch (error) {
      this.onError(`mDNS 模块不可用：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    try {
      this.mdns = factory({ interface: address, reuseAddr: true });
    } catch (error) {
      this.onError(`mDNS 启动失败：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.mdns.on('response', (packet) => this.ingest(packet as MdnsPacket));
    this.mdns.on('error', (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      this.onError(`mDNS 错误：${message}`);
    });
    this.query();
    this.timer = setInterval(() => this.query(), 10_000);
  }

  private query(): void {
    for (const name of SERVICES) {
      this.mdns?.query({ questions: [{ name, type: 'PTR' }] });
    }
  }

  private serviceOf(name: string): MdnsService['service'] | undefined {
    const lower = name.toLowerCase();
    if (lower.includes('_googlecast._tcp')) return 'googlecast';
    if (lower.includes('_androidtvremote2._tcp')) return 'androidtvremote2';
    if (lower.includes('_airplay._tcp')) return 'airplay';
    return undefined;
  }

  private ingest(packet: MdnsPacket): void {
    for (const record of [...(packet.answers ?? []), ...(packet.additionals ?? [])]) {
      if (record.type === 'PTR' && typeof record.data === 'string') {
        const service = this.serviceOf(record.name) ?? this.serviceOf(record.data);
        const current = this.instances.get(record.data) ?? { name: record.data, txt: {} };
        current.service = service ?? current.service;
        this.instances.set(record.data, current);
        this.mdns?.query({ questions: [{ name: record.data, type: 'SRV' }, { name: record.data, type: 'TXT' }] });
      } else if (record.type === 'SRV' && record.data && typeof record.data === 'object') {
        const data = record.data as { port?: number; target?: string };
        const current = this.instances.get(record.name) ?? { name: record.name, txt: {}, service: this.serviceOf(record.name) };
        current.port = data.port;
        current.host = data.target;
        current.service = current.service ?? this.serviceOf(record.name);
        this.instances.set(record.name, current);
        if (data.target) this.mdns?.query({ questions: [{ name: data.target, type: 'A' }] });
      } else if (record.type === 'TXT') {
        const parts = Array.isArray(record.data) ? (record.data as Array<Uint8Array | string>) : [];
        const current = this.instances.get(record.name) ?? { name: record.name, txt: {}, service: this.serviceOf(record.name) };
        current.txt = { ...current.txt, ...decodeTxtList(parts) };
        current.service = current.service ?? this.serviceOf(record.name);
        this.instances.set(record.name, current);
      } else if (record.type === 'A' && typeof record.data === 'string') {
        this.addresses.set(record.name, record.data);
      }
    }
    this.emitReady();
  }

  private emitReady(): void {
    for (const instance of this.instances.values()) {
      if (!instance.service || !instance.port || !instance.host) continue;
      const address = this.addresses.get(instance.host);
      if (!address) continue;
      this.onService({
        service: instance.service,
        name: instance.txt.fn || instance.name,
        host: instance.host,
        port: instance.port,
        address,
        txt: instance.txt
      });
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.mdns?.destroy();
    this.mdns = null;
  }
}
