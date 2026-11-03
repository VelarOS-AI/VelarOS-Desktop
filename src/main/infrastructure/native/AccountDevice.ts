import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import { promisify } from 'node:util'

import { Log } from '@velaros-ai/velaros/core'

const execFileAsync = promisify(execFile)

/** 读取操作系统级机器标识；拿不到时返回 null（回退随机 UUID）。 */
export async function readMachineIdentifier(): Promise<Nullable<string>> {
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync(
        '/usr/sbin/ioreg',
        ['-rd1', '-c', 'IOPlatformExpertDevice'],
        { timeout: 5_000 }
      )
      const match = /"IOPlatformUUID"\s*=\s*"([^"]+)"/u.exec(stdout)
      return match?.[1]?.trim() || null
    }
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync(
        'reg',
        ['query', String.raw`HKLM\SOFTWARE\Microsoft\Cryptography`, '/v', 'MachineGuid'],
        { timeout: 5_000 }
      )
      const match = /MachineGuid\s+REG_SZ\s+(\S+)/u.exec(stdout)
      return match?.[1]?.trim() || null
    }
    for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
      try {
        const value = (await readFile(path, 'utf8')).trim()
        if (value) return value
      } catch {
        // arch-guard:silent-catch-ok 逐个候选路径尝试，单个缺失属于正常情况。
      }
    }
    return null
  } catch (error) {
    Log.tag('cloud-account').warn('读取机器标识失败，设备身份将回退随机 UUID', error)
    return null
  }
}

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
