import os from 'node:os'
const DevicePlatformLabels: Readonly<Record<string, string>> = {
  darwin: 'macOS',
  win32: 'Windows',
  linux: 'Linux',
}

/** 官网设备管理展示用信息，由宿主读取后交付账号服务。 */
export function describeThisDevice(): { deviceName?: string; devicePlatform: string } {
  const platform = DevicePlatformLabels[process.platform] ?? process.platform
  try {
    const hostname = os
      .hostname()
      .replace(/\.(local|lan|home)$/iu, '')
      .trim()
    return hostname
      ? { deviceName: hostname.slice(0, 120), devicePlatform: platform }
      : { devicePlatform: platform }
  } catch {
    // arch-guard:silent-catch-ok 设备名只是展示用元数据，读取失败不能影响登录。
    return { devicePlatform: platform }
  }
}
