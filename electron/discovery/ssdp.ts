import dgram from 'node:dgram';
import { isPrivateAddress, parseIPv4 } from '../../shared/net';
import { header, parseSsdpMessage } from './parse';

const SEARCH_TARGETS = [
  'ssdp:all',
  'urn:schemas-upnp-org:device:MediaRenderer:1',
  'urn:dial-multiscreen-org:service:dial:1',
  'roku:ecp'
];

export interface SsdpAnnouncement {
  address: string;
  location?: string;
  st?: string;
  usn?: string;
  server?: string;
  nts?: string;
  dialApplicationUrl?: string;
}

function searchPacket(st: string): Buffer {
  return Buffer.from(
    'M-SEARCH * HTTP/1.1\r\n' +
      'HOST: 239.255.255.250:1900\r\n' +
      'MAN: "ssdp:discover"\r\n' +
      'MX: 2\r\n' +
      `ST: ${st}\r\n\r\n`,
    'utf8'
  );
}

export class SsdpBrowser {
  private socket: dgram.Socket | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private onAnnounce: (item: SsdpAnnouncement) => void,
    private onError: (message: string) => void
  ) {}

  start(interfaces: string[]): void {
    this.stop();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket = socket;
    socket.on('error', (error) => this.onError(`SSDP 套接字错误：${error.message}`));
    socket.on('message', (buffer, rinfo) => {
      if (!isPrivateAddress(rinfo.address)) return;
      const parsed = parseSsdpMessage(buffer.toString('utf8'));
      if (!parsed) return;
      const location = header(parsed.headers, 'location');
      this.onAnnounce({
        address: rinfo.address,
        location,
        st: header(parsed.headers, 'st') || header(parsed.headers, 'nt'),
        usn: header(parsed.headers, 'usn'),
        server: header(parsed.headers, 'server'),
        nts: header(parsed.headers, 'nts'),
        dialApplicationUrl: header(parsed.headers, 'application-url')
      });
    });
    socket.bind(0, () => {
      try {
        socket.addMembership('239.255.255.250');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.onError(`未能加入 SSDP 多播组，仍会发送搜索：${message}`);
      }
      this.search(interfaces);
      this.timer = setInterval(() => this.search(interfaces), 8000);
    });
  }

  private search(interfaces: string[]): void {
    const socket = this.socket;
    if (!socket) return;
    const targets = interfaces.filter((ip) => parseIPv4(ip) && isPrivateAddress(ip) && !ip.startsWith('169.254.'));
    const used = targets.length ? targets : [''];
    for (const ip of used) {
      if (ip) {
        try {
          socket.setMulticastInterface(ip);
        } catch {
          // 某些虚拟网卡不允许设置多播出口，换下一块即可。
        }
      }
      for (const st of SEARCH_TARGETS) {
        const packet = searchPacket(st);
        socket.send(packet, 0, packet.length, 1900, '239.255.255.250');
      }
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.socket?.close();
    this.socket = null;
  }
}
