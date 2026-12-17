import dgram from 'node:dgram';
import os from 'node:os';
import { isPrivateAddress, parseIPv4, subnetBroadcast } from '../../shared/net';

function magicPacket(mac: string): Buffer {
  const parts = mac.split(/[-:]/).map((part) => Number.parseInt(part, 16));
  if (parts.length !== 6 || parts.some((part) => Number.isNaN(part) || part < 0 || part > 255)) {
    throw new Error('MAC 地址无效，没有发送唤醒包');
  }
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i += 1) {
    for (let j = 0; j < 6; j += 1) packet[6 + i * 6 + j] = parts[j];
  }
  return packet;
}

function broadcastsFor(ip: string): string[] {
  const targets = new Set<string>(['255.255.255.255', ip]);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (!entry.cidr || !isPrivateAddress(entry.address)) continue;
      const broadcast = subnetBroadcast(entry.cidr);
      if (!broadcast) continue;
      const host = parseIPv4(ip);
      const local = parseIPv4(entry.address);
      const maskBits = Number(entry.cidr.split('/')[1]);
      if (!host || !local || !Number.isInteger(maskBits)) continue;
      const mask = (0xffffffff << (32 - maskBits)) >>> 0;
      const hostInt = (((host[0] << 24) | (host[1] << 16) | (host[2] << 8) | host[3]) >>> 0);
      const localInt = (((local[0] << 24) | (local[1] << 16) | (local[2] << 8) | local[3]) >>> 0);
      if ((hostInt & mask) === (localInt & mask)) targets.add(broadcast);
    }
  }
  return [...targets];
}

export function wake(ip: string, mac: string): Promise<string> {
  if (!parseIPv4(ip) || !isPrivateAddress(ip)) return Promise.reject(new Error('只对已发现的局域网地址发送唤醒包'));
  const packet = magicPacket(mac);
  const targets = broadcastsFor(ip);
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', (error) => {
      socket.close();
      reject(error);
    });
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
      } catch {
        // 定向发送仍可继续。
      }
      for (const target of targets) socket.send(packet, 9, target);
      socket.close();
      resolve(`已发送一次网络唤醒到 ${ip}。电视完全断电或未开启网络唤醒时不会开机。`);
    });
  });
}
