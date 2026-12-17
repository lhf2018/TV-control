import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import os from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import { LAN_PORT } from '../../shared/constants';
import { isLoopback, isPrivateAddress } from '../../shared/net';
import { safeEqual } from '../../shared/safety';
import { receiverHtml } from './receiverHtml';

interface MediaRoute {
  filePath: string;
  mime: string;
}

function clientIp(address: string | undefined): string {
  return address || '';
}

function preferredHost(): string {
  const interfaces = os.networkInterfaces();
  const found: Array<{ name: string; address: string }> = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      const ipv4 = entry.family === 'IPv4' || (entry.family as unknown) === 4;
      if (!ipv4 || entry.internal || !isPrivateAddress(entry.address) || entry.address.startsWith('169.254.')) continue;
      found.push({ name, address: entry.address });
    }
  }
  const ethernet = found.find((item) => /以太网|ethernet/i.test(item.name));
  return (ethernet ?? found[0])?.address ?? '127.0.0.1';
}

export class LanServer {
  private server: http.Server | null = null;
  private sockets: WebSocketServer | null = null;
  private sender: WebSocket | null = null;
  private receiver: WebSocket | null = null;
  private code: string | null = null;
  private media = new Map<string, MediaRoute>();
  private live = new Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => void>();
  private attempts = new Map<string, { count: number; resetAt: number }>();
  readonly port = LAN_PORT;

  constructor(
    private log: (line: string) => void,
    private distDir: string
  ) {}

  pageUrl(): string {
    return `http://${preferredHost()}:${this.port}/`;
  }

  info(): { port: number; pageUrl: string; host: string } {
    const host = preferredHost();
    return { port: this.port, pageUrl: `http://${host}:${this.port}/`, host };
  }

  async start(): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) => this.handle(req, res));
    const sockets = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
      const ip = clientIp(req.socket.remoteAddress);
      if (!isPrivateAddress(ip)) {
        socket.destroy();
        return;
      }
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit('connection', ws, req));
    });
    sockets.on('connection', (ws, req) => this.onSocket(ws, req));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, '0.0.0.0', () => resolve());
    });
    this.server = server;
    this.sockets = sockets;
    this.log(`局域网服务已在 ${this.port} 端口监听，非局域网地址会被拒绝`);
  }

  async stop(): Promise<void> {
    this.endSession();
    this.media.clear();
    this.sockets?.close();
    this.sockets = null;
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
    this.server = null;
  }

  currentSession(): { code: string; pageUrl: string; wsUrl: string } | null {
    if (!this.code) return null;
    return { code: this.code, pageUrl: this.pageUrl(), wsUrl: `ws://127.0.0.1:${this.port}/ws` };
  }

  beginSession(): { code: string; pageUrl: string; wsUrl: string } {
    this.code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.attempts.clear();
    if (this.receiver) {
      this.send(this.receiver, { type: 'stop' });
      this.receiver.close();
      this.receiver = null;
    }
    return { code: this.code, pageUrl: this.pageUrl(), wsUrl: `ws://127.0.0.1:${this.port}/ws` };
  }

  endSession(): void {
    this.code = null;
    this.send(this.receiver, { type: 'stop' });
    this.receiver?.close();
    this.receiver = null;
  }

  setMedia(id: string, filePath: string, mime: string): void {
    this.media.set(id, { filePath, mime });
  }

  clearMedia(): void {
    this.media.clear();
  }

  setLiveHandler(token: string, handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): void {
    if (!/^[a-f0-9]{32}$/.test(token)) throw new Error('直播令牌无效');
    this.live.set(token, handler);
  }

  clearLiveHandler(token: string): void {
    this.live.delete(token);
  }

  clearLive(): void {
    this.live.clear();
  }

  private onSocket(ws: WebSocket, req: http.IncomingMessage): void {
    const ip = clientIp(req.socket.remoteAddress);
    let role: 'sender' | 'receiver' | null = null;
    ws.on('message', (data) => {
      const size = Buffer.isBuffer(data) ? data.length : Array.isArray(data) ? data.reduce((sum, item) => sum + item.length, 0) : data.byteLength;
      if (size > 262144) {
        ws.close(1009, 'too-large');
        return;
      }
      let message: { type?: string; role?: string; code?: string; reason?: string };
      try {
        message = JSON.parse(data.toString()) as typeof message;
      } catch {
        ws.close(1003, 'bad-json');
        return;
      }
      if (message.type === 'hello') {
        if (message.role === 'sender') {
          if (!isLoopback(ip)) {
            this.send(ws, { type: 'rejected', reason: '发送端只允许本机连接。' });
            ws.close();
            return;
          }
          role = 'sender';
          this.sender = ws;
          if (this.receiver) this.send(ws, { type: 'receiver-ready' });
          return;
        }
        if (message.role === 'receiver') {
          const result = this.authorize(ip, message.code || '');
          if (!result.ok) {
            this.send(ws, { type: 'rejected', reason: result.reason });
            ws.close();
            return;
          }
          if (this.receiver && this.receiver.readyState === ws.OPEN) {
            this.send(ws, { type: 'rejected', reason: '已经有接收端连着。请先停止当前投屏。' });
            ws.close();
            return;
          }
          role = 'receiver';
          this.receiver = ws;
          this.send(ws, { type: 'accepted' });
          this.send(this.sender, { type: 'receiver-ready' });
          this.log(`接收端已通过连接码校验（${isLoopback(ip) ? '本机' : '局域网'}）`);
        }
        return;
      }
      if (!role) {
        ws.close();
        return;
      }
      if (message.type === 'offer' && ws === this.sender) this.send(this.receiver, message);
      else if (message.type === 'answer' && ws === this.receiver) this.send(this.sender, message);
      else if (message.type === 'ice') this.send(ws === this.sender ? this.receiver : this.sender, message);
      else if (message.type === 'stats' && ws === this.receiver) this.send(this.sender, message);
      else if (message.type === 'stop' && ws === this.sender) this.send(this.receiver, message);
    });
    ws.on('close', () => {
      if (this.sender === ws) this.sender = null;
      if (this.receiver === ws) {
        this.receiver = null;
        this.send(this.sender, { type: 'receiver-left' });
      }
    });
  }

  private authorize(ip: string, code: string): { ok: true } | { ok: false; reason: string } {
    if (!this.code) return { ok: false, reason: '电脑还没有开始投屏。' };
    const now = Date.now();
    const attempt = this.attempts.get(ip);
    if (attempt && attempt.resetAt > now && attempt.count >= 8) {
      return { ok: false, reason: '连接码错误次数过多，请稍后再试。' };
    }
    if (!safeEqual(code, this.code)) {
      const next = attempt && attempt.resetAt > now ? attempt.count + 1 : 1;
      this.attempts.set(ip, { count: next, resetAt: now + 60_000 });
      return { ok: false, reason: '连接码不正确。' };
    }
    return { ok: true };
  }

  private send(socket: WebSocket | null, message: unknown): void {
    if (!socket || socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify(message));
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const ip = clientIp(req.socket.remoteAddress);
    if (!isPrivateAddress(ip)) {
      res.writeHead(403);
      res.end('仅限局域网');
      return;
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, port: this.port }));
      return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(receiverHtml);
      return;
    }
    if (url.pathname.startsWith('/app')) {
      this.serveApp(url.pathname, ip, res);
      return;
    }
    if (url.pathname.startsWith('/media/')) {
      this.serveMedia(url.pathname.slice('/media/'.length), req, res);
      return;
    }
    const live = url.pathname.match(/^\/live\/([a-f0-9]{32})\/stream\.ts$/);
    if (live) {
      const handler = this.live.get(live[1]);
      if (!handler) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('直播流不存在或已停止');
        return;
      }
      handler(req, res);
      return;
    }
    res.writeHead(404);
    res.end('未找到');
  }

  private serveApp(pathname: string, ip: string, res: http.ServerResponse): void {
    if (!isLoopback(ip)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('控制台只允许本机访问');
      return;
    }
    let relative = pathname.replace(/^\/app/, '') || '/index.html';
    if (relative === '/') relative = '/index.html';
    const root = path.resolve(this.distDir);
    const file = path.resolve(root, `.${relative}`);
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404);
      res.end('界面文件不存在');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.json': 'application/json'
    };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  }

  private serveMedia(id: string, req: http.IncomingMessage, res: http.ServerResponse): void {
    if (!/^[a-f0-9]{32}$/.test(id)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const route = this.media.get(id);
    if (!route || !fs.existsSync(route.filePath)) {
      res.writeHead(404);
      res.end('媒体不存在');
      return;
    }
    const stat = fs.statSync(route.filePath);
    const headers: Record<string, string | number> = {
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Cache-Control': 'no-store',
      'Content-Type': route.mime,
      'transferMode.dlna.org': 'Streaming',
      'X-Content-Type-Options': 'nosniff'
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, headers);
      res.end();
      return;
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, { ...headers, 'Content-Length': stat.size });
      res.end();
      return;
    }
    const range = req.headers.range;
    if (!range) {
      res.writeHead(200, { ...headers, 'Content-Length': stat.size });
      fs.createReadStream(route.filePath).pipe(res);
      return;
    }
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : stat.size - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    end = Math.min(end, stat.size - 1);
    res.writeHead(206, {
      ...headers,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`
    });
    fs.createReadStream(route.filePath, { start, end }).pipe(res);
  }
}
