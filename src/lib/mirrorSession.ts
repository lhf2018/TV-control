import { qualityProfile } from '../../shared/constants';
import type { MetricNumbers, MirrorStartOptions } from '../../shared/types';
import type { TvControlApi } from '../global';

export type MirrorPhase = 'idle' | 'starting' | 'waiting' | 'connecting' | 'live' | 'paused' | 'error';

export interface StatLine {
  label: string;
  value: string;
  measured: boolean;
}

export interface MirrorView {
  phase: MirrorPhase;
  message: string;
  code: string | null;
  pageUrl: string | null;
  audioOn: boolean;
  audioError: string | null;
  capturePath: string | null;
  preview: MediaStream | null;
  metrics: MetricNumbers;
  lines: StatLine[];
}

const emptyMetrics = (): MetricNumbers => ({
  framesEncoded: null,
  framesDecoded: null,
  bytesSent: null,
  bytesReceived: null,
  rttSeconds: null,
  packetsLost: null,
  fractionLost: null,
  actualFps: null,
  actualBitrate: null,
  audioBitrate: null,
  frameWidth: null,
  frameHeight: null,
  capturedWidth: null,
  capturedHeight: null,
  encoder: null,
  codec: null,
  qualityLimitation: null,
  candidateType: null,
  framesDropped: null,
  processCpu: null,
  processMemoryMB: null
});

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function textLine(label: string, value: string | null, measured = true): StatLine {
  if (!value) return { label, value: '未测量', measured: false };
  return { label, value, measured };
}

function numberLine(label: string, value: number | null, format: (value: number) => string): StatLine {
  if (value === null) return { label, value: '未测量', measured: false };
  return { label, value: format(value), measured: true };
}

function preferVideoCodec(sdp: string, codec: string): string {
  const lines = sdp.split(/\r\n/);
  const videoIndex = lines.findIndex((line) => line.startsWith('m=video'));
  if (videoIndex < 0) return sdp;
  const wanted = new Set<string>();
  for (const line of lines) {
    const match = /^a=rtpmap:(\d+)\s+([^/]+)/i.exec(line);
    if (match && match[2].toLowerCase() === codec.toLowerCase()) wanted.add(match[1]);
  }
  if (wanted.size === 0) return sdp;
  const parts = lines[videoIndex].split(' ');
  const payload = parts.slice(3);
  const preferred = payload.filter((item) => wanted.has(item));
  const rest = payload.filter((item) => !wanted.has(item));
  lines[videoIndex] = [...parts.slice(0, 3), ...preferred, ...rest].join(' ');
  return lines.join('\r\n');
}

function hintVideoBitrate(sdp: string, minBps: number, startBps: number, maxBps: number): string {
  const lines = sdp.split(/\r\n/);
  const videoIndex = lines.findIndex((line) => line.startsWith('m=video'));
  if (videoIndex < 0) return sdp;
  const min = Math.round(minBps / 1000);
  const start = Math.round(startBps / 1000);
  const max = Math.round(maxBps / 1000);
  lines.splice(videoIndex + 1, 0, `b=AS:${max}`, `a=x-google-min-bitrate:${min}`, `a=x-google-start-bitrate:${start}`, `a=x-google-max-bitrate:${max}`);
  return lines.join('\r\n');
}

function bitrate(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)} Mb/s`;
  if (value >= 1000) return `${Math.round(value / 1000)} kb/s`;
  return `${Math.round(value)} b/s`;
}

type SignalMessage = {
  type?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  reason?: string;
  framesDecoded?: number;
  bytesReceived?: number;
  framesDropped?: number;
};

export class MirrorSession {
  private listeners = new Set<() => void>();
  private viewState: MirrorView = {
    phase: 'idle',
    message: '还没有开始投屏',
    code: null,
    pageUrl: null,
    audioOn: true,
    audioError: null,
    capturePath: null,
    preview: null,
    metrics: emptyMetrics(),
    lines: []
  };
  private pc: RTCPeerConnection | null = null;
  private ws: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private videoSender: RTCRtpSender | null = null;
  private timer: number | null = null;
  private stopping = false;
  private paused = false;
  private targetBitrate = 0;
  private minBitrate = 0;
  private maxBitrate = 0;
  private goodStreak = 0;
  private lastVideoBytes: number | null = null;
  private lastAudioBytes: number | null = null;
  private lastSampleAt = 0;
  private remoteStats: { framesDecoded?: number; bytesReceived?: number; framesDropped?: number } = {};
  private pendingIce: RTCIceCandidateInit[] = [];
  private options: MirrorStartOptions | null = null;

  constructor(private api: TvControlApi) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot(): MirrorView {
    return this.viewState;
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private patch(partial: Partial<MirrorView>): void {
    this.viewState = { ...this.viewState, ...partial, lines: partial.lines ?? this.linesFor(partial.metrics ?? this.viewState.metrics) };
    this.emit();
  }

  private linesFor(metrics: MetricNumbers): StatLine[] {
    const options = this.options;
    return [
      textLine('设定上限', options ? `${options.width}×${options.height} @ ${options.fps}` : null),
      numberLine('采集分辨率', metrics.capturedWidth && metrics.capturedHeight ? metrics.capturedWidth : null, () => `${metrics.capturedWidth}×${metrics.capturedHeight}`),
      numberLine('发送分辨率', metrics.frameWidth && metrics.frameHeight ? metrics.frameWidth : null, () => `${metrics.frameWidth}×${metrics.frameHeight}`),
      numberLine('统计帧率', metrics.actualFps, (value) => `${value.toFixed(1)} fps`),
      numberLine('实时码率', metrics.actualBitrate, bitrate),
      numberLine('目标码率', this.targetBitrate || null, bitrate),
      numberLine('音频码率', metrics.audioBitrate, bitrate),
      numberLine('网络往返', metrics.rttSeconds, (value) => `${Math.round(value * 1000)} ms`),
      textLine('端到端画面延迟', null),
      numberLine('累计丢包', metrics.packetsLost, (value) => String(Math.round(value))),
      numberLine('接收端丢帧', metrics.framesDropped, (value) => String(Math.round(value))),
      numberLine('已编码帧', metrics.framesEncoded, (value) => String(Math.round(value))),
      numberLine('接收端解码帧', metrics.framesDecoded, (value) => String(Math.round(value))),
      textLine('编码实现', metrics.encoder),
      textLine('编码格式', metrics.codec),
      textLine('画质受限', metrics.qualityLimitation === 'none' ? '无' : metrics.qualityLimitation),
      textLine('候选类型', metrics.candidateType),
      numberLine('主进程 CPU', metrics.processCpu, (value) => `${value.toFixed(1)}%`),
      numberLine('主进程内存', metrics.processMemoryMB, (value) => `${value.toFixed(0)} MB`)
    ];
  }

  async start(options: MirrorStartOptions, deviceId?: string): Promise<void> {
    if (this.viewState.phase === 'starting' || this.viewState.phase === 'live' || this.viewState.phase === 'waiting') return;
    this.stopping = false;
    this.paused = false;
    this.options = options;
    this.remoteStats = {};
    this.lastVideoBytes = null;
    this.lastAudioBytes = null;
    this.lastSampleAt = 0;
    const profile = qualityProfile(options.mode);
    this.minBitrate = profile.minBitrate;
    this.maxBitrate = profile.maxBitrate;
    this.targetBitrate = profile.startBitrate;
    this.patch({ phase: 'starting', message: '正在采集屏幕', preview: null, audioError: null, metrics: emptyMetrics() });
    try {
      const session = await this.api.beginSession(deviceId);
      const captured = await this.capture(options);
      this.stream = captured.stream;
      const video = captured.stream.getVideoTracks()[0];
      if (video) video.contentHint = options.mode === 'high' ? 'detail' : 'motion';
      this.patch({
        phase: 'waiting',
        message: '采集已开始，等待接收端输入连接码',
        code: session.code,
        pageUrl: session.pageUrl,
        preview: captured.stream,
        audioOn: options.audio && !captured.audioError,
        audioError: captured.audioError ?? null,
        capturePath: captured.path
      });
      await this.api.setMirroring(true);
      await this.openSignal(session.wsUrl);
      this.timer = window.setInterval(() => void this.sample(), 1000);
    } catch (error) {
      await this.release();
      const message = error instanceof Error ? error.message : String(error);
      this.patch({ phase: 'error', message, preview: null, code: null });
      throw error;
    }
  }

  private async capture(options: MirrorStartOptions): Promise<{ stream: MediaStream; path: string; audioError?: string }> {
    await this.api.prepareCapture({ sourceId: options.sourceId, audio: options.audio });
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: options.width }, height: { ideal: options.height }, frameRate: { ideal: options.fps, max: options.fps } },
        audio: options.audio
      });
      return this.ensureAudio(stream, options.audio, 'getDisplayMedia + WASAPI loopback');
    } catch (displayError) {
      const video = {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: options.sourceId,
          maxWidth: options.width,
          maxHeight: options.height,
          maxFrameRate: options.fps
        }
      };
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: options.audio ? { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: options.sourceId } } : false,
          video
        } as MediaStreamConstraints);
        return this.ensureAudio(stream, options.audio, 'desktopCapturer');
      } catch (error) {
        if (options.audio) {
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video } as MediaStreamConstraints);
            const message = error instanceof Error ? error.message : String(error);
            return { stream, path: 'desktopCapturer', audioError: `系统声音没有采到：${message}` };
          } catch {
            // 继续抛出原始画面错误。
          }
        }
        const first = displayError instanceof Error ? displayError.message : String(displayError);
        const second = error instanceof Error ? error.message : String(error);
        throw new Error(`屏幕采集失败。显示采集：${first}。桌面采集：${second}`);
      }
    }
  }

  private ensureAudio(stream: MediaStream, audio: boolean, path: string): { stream: MediaStream; path: string; audioError?: string } {
    if (audio && stream.getAudioTracks().length === 0) {
      return { stream, path, audioError: '采集接口没有返回系统音频轨道，麦克风没有被打开。' };
    }
    return { stream, path };
  }

  private openSignal(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'hello', role: 'sender' }));
        resolve();
      };
      ws.onerror = () => reject(new Error('信令连接失败'));
      ws.onclose = () => {
        if (!this.stopping && this.viewState.phase !== 'idle') {
          this.patch({ message: '信令连接已断开。已经建立的画面可能还在继续，停止按钮仍然有效。' });
        }
      };
      ws.onmessage = (event) => void this.onSignal(JSON.parse(String(event.data)) as SignalMessage);
    });
  }

  private async onSignal(message: SignalMessage): Promise<void> {
    if (message.type === 'receiver-ready') {
      this.patch({ phase: this.paused ? 'paused' : 'connecting', message: '接收端已通过连接码，正在建立传输' });
      await this.offer();
      return;
    }
    if (message.type === 'answer' && message.sdp && this.pc) {
      await this.pc.setRemoteDescription(message.sdp);
      for (const candidate of this.pendingIce) await this.pc.addIceCandidate(candidate);
      this.pendingIce = [];
      return;
    }
    if (message.type === 'ice' && message.candidate) {
      if (!this.pc?.remoteDescription) this.pendingIce.push(message.candidate);
      else await this.pc.addIceCandidate(message.candidate);
      return;
    }
    if (message.type === 'receiver-left') {
      this.patch({ phase: 'waiting', message: '接收端已断开，等待下一次连接' });
      return;
    }
    if (message.type === 'stats') {
      this.remoteStats = {
        framesDecoded: message.framesDecoded,
        bytesReceived: message.bytesReceived,
        framesDropped: message.framesDropped
      };
    }
  }

  private async offer(): Promise<void> {
    const stream = this.stream;
    if (!stream) return;
    this.pc?.close();
    this.pendingIce = [];
    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;
    pc.onicecandidate = (event) => {
      if (event.candidate) this.ws?.send(JSON.stringify({ type: 'ice', candidate: event.candidate }));
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        this.patch({ phase: this.paused ? 'paused' : 'live', message: this.paused ? '投屏已暂停' : '正在投屏' });
      } else if (pc.connectionState === 'failed') {
        this.patch({ phase: 'error', message: '传输失败。可以停止后重新开始。端到端延迟没有用往返时间冒充。' });
      }
    };
    for (const track of stream.getTracks()) {
      const sender = pc.addTrack(track, stream);
      if (track.kind === 'video') this.videoSender = sender;
    }
    const transceiver = pc.getTransceivers().find((item) => item.sender.track?.kind === 'video');
    const caps = RTCRtpSender.getCapabilities('video');
    if (transceiver && caps) {
      const h264 = caps.codecs.filter((codec) => codec.mimeType.toLowerCase() === 'video/h264');
      const rest = caps.codecs.filter((codec) => codec.mimeType.toLowerCase() !== 'video/h264');
      if (h264.length) {
        try {
          transceiver.setCodecPreferences([...h264, ...rest]);
        } catch {
          // 旧内核不支持编码偏好，统计里会显示实际编码。
        }
      }
    }
    await this.applyBitrate();
    const offer = await pc.createOffer();
    if (offer.sdp) offer.sdp = hintVideoBitrate(preferVideoCodec(offer.sdp, 'H264'), this.minBitrate, this.targetBitrate, this.maxBitrate);
    await pc.setLocalDescription(offer);
    this.ws?.send(JSON.stringify({ type: 'offer', sdp: pc.localDescription }));
  }

  private async applyBitrate(): Promise<void> {
    const sender = this.videoSender;
    const options = this.options;
    if (!sender || !options) return;
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
    params.degradationPreference = options.mode === 'high' ? 'maintain-resolution' : options.mode === 'low' ? 'maintain-framerate' : 'balanced';
    params.encodings[0].maxBitrate = this.targetBitrate;
    params.encodings[0].maxFramerate = options.fps;
    params.encodings[0].scaleResolutionDownBy = 1;
    await sender.setParameters(params);
  }

  private async sample(): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    const metrics = emptyMetrics();
    const reports = Array.from(pc.getStats ? (await pc.getStats()).values() : []);
    const codecs = new Map<string, string>();
    for (const report of reports) {
      if (report.type === 'codec' && typeof report.mimeType === 'string') codecs.set(report.id, report.mimeType);
    }
    for (const report of reports) {
      if (report.type === 'outbound-rtp' && report.kind === 'video') {
        metrics.framesEncoded = num(report.framesEncoded);
        metrics.bytesSent = num(report.bytesSent);
        metrics.actualFps = num(report.framesPerSecond);
        metrics.frameWidth = num(report.frameWidth);
        metrics.frameHeight = num(report.frameHeight);
        metrics.encoder = typeof report.encoderImplementation === 'string' ? report.encoderImplementation : null;
        metrics.qualityLimitation = typeof report.qualityLimitationReason === 'string' ? report.qualityLimitationReason : null;
        if (typeof report.codecId === 'string') metrics.codec = codecs.get(report.codecId) ?? null;
      }
      if (report.type === 'outbound-rtp' && report.kind === 'audio') {
        const bytes = num(report.bytesSent);
        if (bytes !== null && this.lastAudioBytes !== null && this.lastSampleAt) {
          const dt = (performance.now() - this.lastSampleAt) / 1000;
          if (dt > 0 && bytes >= this.lastAudioBytes) metrics.audioBitrate = ((bytes - this.lastAudioBytes) * 8) / dt;
        }
        this.lastAudioBytes = bytes;
      }
    }
    const pair = reports.find((report) => report.type === 'candidate-pair' && report.state === 'succeeded' && (report.nominated || report.selected));
    metrics.rttSeconds = num(pair?.currentRoundTripTime);
    const local = reports.find((report) => report.id === pair?.localCandidateId);
    metrics.candidateType = typeof local?.candidateType === 'string' ? local.candidateType : null;
    const remote = reports.find((report) => report.type === 'remote-inbound-rtp' && report.kind === 'video');
    metrics.packetsLost = num(remote?.packetsLost);
    metrics.fractionLost = num(remote?.fractionLost);
    if (metrics.rttSeconds === null) metrics.rttSeconds = num(remote?.roundTripTime);
    const settings = this.stream?.getVideoTracks()[0]?.getSettings();
    metrics.capturedWidth = num(settings?.width);
    metrics.capturedHeight = num(settings?.height);
    metrics.framesDecoded = num(this.remoteStats.framesDecoded);
    metrics.bytesReceived = num(this.remoteStats.bytesReceived);
    metrics.framesDropped = num(this.remoteStats.framesDropped);
    const now = performance.now();
    if (metrics.bytesSent !== null && this.lastVideoBytes !== null && this.lastSampleAt) {
      const dt = (now - this.lastSampleAt) / 1000;
      if (dt > 0 && metrics.bytesSent >= this.lastVideoBytes) metrics.actualBitrate = ((metrics.bytesSent - this.lastVideoBytes) * 8) / dt;
    }
    this.lastVideoBytes = metrics.bytesSent;
    this.lastSampleAt = now;
    try {
      const usage = await this.api.getUsage();
      metrics.processCpu = num(usage.cpuPercent);
      metrics.processMemoryMB = num(usage.memoryMB);
    } catch {
      metrics.processCpu = null;
      metrics.processMemoryMB = null;
    }
    if (metrics.fractionLost !== null) {
      if (metrics.fractionLost > 0.08 || (metrics.rttSeconds !== null && metrics.rttSeconds > 0.2)) {
        this.targetBitrate = Math.max(this.minBitrate, Math.round(this.targetBitrate * 0.75));
        this.goodStreak = 0;
        await this.applyBitrate().catch(() => undefined);
      } else if (metrics.fractionLost < 0.01 && (metrics.rttSeconds === null || metrics.rttSeconds < 0.08)) {
        this.goodStreak += 1;
        if (this.goodStreak >= 3) {
          this.targetBitrate = Math.min(this.maxBitrate, Math.round(this.targetBitrate * 1.12));
          this.goodStreak = 0;
          await this.applyBitrate().catch(() => undefined);
        }
      }
    }
    this.patch({ metrics });
  }

  setAudio(on: boolean): void {
    const track = this.stream?.getAudioTracks()[0];
    if (!track) {
      this.patch({ audioOn: false, audioError: this.viewState.audioError ?? '当前采集没有系统音频轨道' });
      return;
    }
    track.enabled = on && !this.paused;
    this.patch({ audioOn: on });
  }

  pause(): void {
    if (!this.stream) return;
    this.paused = true;
    this.stream.getTracks().forEach((track) => {
      track.enabled = false;
    });
    this.patch({ phase: 'paused', message: '投屏已暂停，画面停在接收端。停止后会释放采集。' });
  }

  resume(): void {
    if (!this.stream) return;
    this.paused = false;
    const video = this.stream.getVideoTracks()[0];
    if (video) video.enabled = true;
    const audio = this.stream.getAudioTracks()[0];
    if (audio) audio.enabled = this.viewState.audioOn;
    const live = this.pc?.connectionState === 'connected';
    this.patch({ phase: live ? 'live' : 'waiting', message: live ? '正在投屏' : '采集已继续，等待接收端' });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    try {
      this.ws?.send(JSON.stringify({ type: 'stop' }));
    } catch {
      // 信令已经断开时仍然要释放采集。
    }
    await this.release();
    await this.api.endSession().catch(() => undefined);
    await this.api.setMirroring(false).catch(() => undefined);
    this.options = null;
    this.targetBitrate = 0;
    this.viewState = {
      phase: 'idle',
      message: '投屏已停止，采集和传输已释放',
      code: null,
      pageUrl: null,
      audioOn: true,
      audioError: null,
      capturePath: null,
      preview: null,
      metrics: emptyMetrics(),
      lines: this.linesFor(emptyMetrics())
    };
    this.emit();
  }

  private async release(): Promise<void> {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = null;
    this.pc?.close();
    this.pc = null;
    this.videoSender = null;
    this.ws?.close();
    this.ws = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
