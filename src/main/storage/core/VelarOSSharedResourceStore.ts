import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { Log } from '@velaros-ai/core'

interface VelarOSSharedResourceStoreOptions {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  homeDirectory?: string
}

const VelarOSSharedResourceDirectoryNames = [
  'codegraph',
  'markitdown',
  'computer-use',
  'whisper',
] as const

const log = Log.tag('VelarOSSharedResourceStore')

/**
 * `@velaros-ai/system/shared-resources` 磁盘 ABI v1 的产品兼容投影。
 *
 * 当前发布锁仍指向尚未导出该子路径的 System 版本，因此在下一次 Platform 依赖升级前由
 * Desktop 保留这层纯路径适配；磁盘布局与 Platform 权威实现由同组契约测试钉死。
 */
function resolveVelarOSSharedDataRoot(
  options: VelarOSSharedResourceStoreOptions = {}
): string {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const homeDirectory = options.homeDirectory ?? homedir()
  const override = env['VELAROS_SHARED_DATA_ROOT']?.trim()
  if (override) return override

  if (platform === 'win32') {
    const localAppData = env['LOCALAPPDATA']?.trim()
    const appData = env['APPDATA']?.trim()
    return join(localAppData || appData || join(homeDirectory, 'AppData', 'Local'), 'VelarOS')
  }

  if (platform === 'darwin')
    return join(homeDirectory, 'Library', 'Application Support', 'VelarOS')

  const xdgDataHome = env['XDG_DATA_HOME']?.trim()
  return join(xdgDataHome || join(homeDirectory, '.local', 'share'), 'VelarOS')
}

function resolveVelarOSSharedResourcesRoot(
  options: VelarOSSharedResourceStoreOptions = {}
): string {
  return join(resolveVelarOSSharedDataRoot(options), 'shared', 'resources')
}

/**
 * 把旧 Desktop 私有资源就地收编到共享根。目标已存在或 rename 失败时保留旧目录，resolver
 * 仍会从兼容根读取，因此迁移不会为追求“干净”而删除唯一可用副本。
 */
function migrateLegacyVelarOSResources(
  legacyRoot: string,
  sharedRoot: string
): { moved: string[]; retained: string[] } {
  mkdirSync(sharedRoot, { recursive: true })
  const moved: string[] = []
  const retained: string[] = []
  for (const directoryName of VelarOSSharedResourceDirectoryNames) {
    const legacyDirectory = join(legacyRoot, directoryName)
    if (!existsSync(legacyDirectory)) continue
    const sharedDirectory = join(sharedRoot, directoryName)
    if (existsSync(sharedDirectory)) {
      retained.push(directoryName)
      continue
    }
    try {
      renameSync(legacyDirectory, sharedDirectory)
      moved.push(directoryName)
    } catch (error) {
      log.warn('旧版产品资源迁移到共享根失败，保留兼容副本', {
        directoryName,
        legacyDirectory,
        sharedDirectory,
        error,
      })
      retained.push(directoryName)
    }
  }
  return { moved, retained }
}

export {
  migrateLegacyVelarOSResources,
  resolveVelarOSSharedDataRoot,
  resolveVelarOSSharedResourcesRoot,
  VelarOSSharedResourceDirectoryNames,
  type VelarOSSharedResourceStoreOptions,
}
