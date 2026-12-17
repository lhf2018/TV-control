import type { SystemCapabilities } from '../../shared/types';
import type { TvControlApi } from '../global';
import type { MirrorSession } from './mirrorSession';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runSelfTest(session: MirrorSession, api: TvControlApi): Promise<Record<string, unknown>> {
  const notes: string[] = [];
  const caps: SystemCapabilities = await api.getCapabilities();
  const before = await api.encoderSnapshot();
  const sources = await api.getSources();
  const screenSource = sources.find((source) => source.type === 'screen');
  if (!screenSource) {
    return { pass: false, notes: ['没有拿到屏幕采集源'], os: caps.os, gpu: caps.gpus };
  }
  const width = Math.min(1280, screenSource.pixelWidth ?? 1280);
  const height = Math.min(720, screenSource.pixelHeight ?? 720);
  try {
    await session.start({ sourceId: screenSource.id, audio: true, width, height, fps: 30, mode: 'balanced' });
  } catch (error) {
    return {
      pass: false,
      notes: [error instanceof Error ? error.message : String(error)],
      os: caps.os,
      gpu: caps.gpus
    };
  }
  const opened = await api.openSimulator();
  if (!opened.ok) notes.push(opened.message);
  const deadline = Date.now() + 30_000;
  let view = session.snapshot();
  while (Date.now() < deadline) {
    view = session.snapshot();
    const encoded = view.metrics.framesEncoded ?? 0;
    const decoded = view.metrics.framesDecoded ?? 0;
    if (view.phase === 'live' && encoded > 0 && decoded > 0) {
      await sleep(8000);
      view = session.snapshot();
      break;
    }
    await sleep(500);
  }
  const after = await api.encoderSnapshot();
  const devices = await api.getDevices();
  const encoded = view.metrics.framesEncoded ?? 0;
  const decoded = view.metrics.framesDecoded ?? 0;
  const pass = view.phase === 'live' && encoded > 0 && decoded > 0;
  if (!pass) notes.push(view.message);
  if (view.audioError) notes.push(view.audioError);
  const result = {
    time: new Date().toISOString(),
    pass,
    phase: view.phase,
    message: view.message,
    capturePath: view.capturePath,
    audioError: view.audioError,
    metrics: view.metrics,
    notes,
    deviceCount: devices.length,
    devices: devices.map((device) => ({
      name: device.name,
      brand: device.brand,
      model: device.model,
      address: device.address,
      online: device.online,
      screenMirrorNative: device.capabilities.screenMirrorNative,
      dlnaMedia: device.capabilities.dlnaMedia,
      googleCastMedia: device.capabilities.googleCastMedia,
      remoteProtocol: device.capabilities.remoteProtocol ?? null
    })),
    encoderBefore: before,
    encoderAfter: after,
    os: caps.os,
    cpu: caps.cpu,
    memoryGB: caps.memoryGB,
    gpu: caps.gpus,
    displays: caps.displays,
    preferredLan: caps.preferredLan,
    miracast: caps.miracast,
    ffmpeg: caps.ffmpeg,
    hardwareEncode: caps.hardwareEncode,
    versions: caps.versions
  };
  await session.stop();
  return result;
}
