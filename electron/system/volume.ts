import { runFile } from './exec';

function wrap(body: string): string {
  return `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int RegisterControlChangeNotify(IntPtr pNotify);
  int UnregisterControlChangeNotify(IntPtr pNotify);
  int GetChannelCount(out uint pnChannelCount);
  int SetMasterVolumeLevel(float fLevelDB, Guid pguidEventContext);
  int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
  int GetMasterVolumeLevel(out float pfLevelDB);
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int SetChannelVolumeLevel(uint nChannel, float fLevelDB, Guid pguidEventContext);
  int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, Guid pguidEventContext);
  int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
  int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
  int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject { }
public static class Vol {
  static IAudioEndpointVolume Endpoint() {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
    IMMDevice device;
    enumerator.GetDefaultAudioEndpoint(0, 1, out device);
    Guid iid = typeof(IAudioEndpointVolume).GUID;
    object raw;
    device.Activate(ref iid, 1, IntPtr.Zero, out raw);
    return (IAudioEndpointVolume)raw;
  }
  public static float Get() {
    float level;
    Endpoint().GetMasterVolumeLevelScalar(out level);
    return level;
  }
  public static void Set(float level) {
    if (level < 0f) level = 0f;
    if (level > 1f) level = 1f;
    Endpoint().SetMasterVolumeLevelScalar(level, Guid.Empty);
  }
  public static bool GetMute() {
    bool mute;
    Endpoint().GetMute(out mute);
    return mute;
  }
  public static void SetMute(bool mute) {
    Endpoint().SetMute(mute, Guid.Empty);
  }
}
"@
${body}
`.trim();
}

function parsePercent(stdout: string): number {
  const value = Number(String(stdout).trim().split(/\r?\n/).filter(Boolean).pop());
  if (!Number.isFinite(value)) throw new Error('系统音量返回无效');
  return Math.max(0, Math.min(100, Math.round(value)));
}

export async function getSystemVolume(): Promise<number> {
  const result = await runFile(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', wrap('Write-Output ([Math]::Round([Vol]::Get() * 100))')],
    12000
  );
  if (!result.ok) throw new Error(result.error || '读取系统音量失败');
  return parsePercent(result.stdout);
}

export async function setSystemVolume(level: number): Promise<number> {
  const desired = Math.max(0, Math.min(100, Math.round(level)));
  const result = await runFile(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      wrap(`[Vol]::Set(${(desired / 100).toFixed(4)}); Write-Output ([Math]::Round([Vol]::Get() * 100))`)
    ],
    12000
  );
  if (!result.ok) throw new Error(result.error || '设置系统音量失败');
  return parsePercent(result.stdout);
}

export async function adjustSystemVolume(delta: number): Promise<{ before: number; after: number }> {
  const before = await getSystemVolume();
  const after = await setSystemVolume(before + delta);
  return { before, after };
}

export async function setSystemMute(mute: boolean): Promise<boolean> {
  const result = await runFile(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      wrap(`[Vol]::SetMute($${mute ? 'true' : 'false'}); if ([Vol]::GetMute()) { '1' } else { '0' }`)
    ],
    12000
  );
  if (!result.ok) throw new Error(result.error || '设置系统静音失败');
  return result.stdout.trim().split(/\r?\n/).filter(Boolean).pop() === '1';
}
