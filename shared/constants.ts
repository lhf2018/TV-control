export const LAN_PORT = 39281;

export const RESOLUTIONS = [
  { id: '720p', width: 1280, height: 720, label: '720P' },
  { id: '1080p', width: 1920, height: 1080, label: '1080P' },
  { id: '4k', width: 3840, height: 2160, label: '4K' }
] as const;

export const FRAME_RATES = [30, 60] as const;

export type QualityMode = 'low' | 'balanced' | 'high';

export interface QualityProfile {
  id: QualityMode;
  label: string;
  detail: string;
  minBitrate: number;
  startBitrate: number;
  maxBitrate: number;
}

export const QUALITY_PROFILES: QualityProfile[] = [
  {
    id: 'low',
    label: '低延迟',
    detail: '优先保住帧率，码率上限 6 Mb/s，最高 1080P。',
    minBitrate: 1_200_000,
    startBitrate: 4_000_000,
    maxBitrate: 6_000_000
  },
  {
    id: 'balanced',
    label: '均衡',
    detail: '1080P 为主，4K 只开 30 帧，码率在 2.5–16 Mb/s 之间调整。',
    minBitrate: 2_500_000,
    startBitrate: 8_000_000,
    maxBitrate: 16_000_000
  },
  {
    id: 'high',
    label: '高清画质',
    detail: '允许 4K 60 帧，码率在 6–45 Mb/s 之间调整。',
    minBitrate: 6_000_000,
    startBitrate: 20_000_000,
    maxBitrate: 45_000_000
  }
];

export function qualityProfile(mode: QualityMode): QualityProfile {
  return QUALITY_PROFILES.find((item) => item.id === mode) ?? QUALITY_PROFILES[1];
}
