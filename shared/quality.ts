import { qualityProfile, type QualityMode } from './constants';

export function optionAllowed(
  mode: QualityMode,
  width: number,
  height: number,
  fps: number,
  displayWidth: number | null,
  displayHeight: number | null,
  refreshRate: number | null
): { ok: boolean; reason: string } {
  if (displayWidth && displayHeight && (width > displayWidth || height > displayHeight)) {
    return {
      ok: false,
      reason: `这块屏幕是 ${displayWidth}×${displayHeight}，不能选出更高的物理分辨率。`
    };
  }
  if (refreshRate !== null && fps > refreshRate + 1) {
    return { ok: false, reason: `这块屏幕的刷新率是 ${refreshRate} Hz，${fps} 帧选项不可用。` };
  }
  if (mode === 'low' && height > 1080) {
    return { ok: false, reason: '低延迟模式最高 1080P，避免码率把延迟拉高。' };
  }
  if (mode === 'balanced' && height > 1080 && fps > 30) {
    return { ok: false, reason: '均衡模式的 4K 只提供 30 帧。需要 4K 60 帧时请改用高清画质模式。' };
  }
  return { ok: true, reason: qualityProfile(mode).detail };
}
