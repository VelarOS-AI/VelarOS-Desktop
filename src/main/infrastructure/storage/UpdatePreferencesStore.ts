import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

import type { DesktopUpdateChannel } from '@velaros/ipc'

import { isPlainObject, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

interface UpdatePreferencesFile {
  readonly version: 2
  readonly automaticDownloads: boolean
  readonly channel: DesktopUpdateChannel
}

function isDesktopUpdateChannel(value: unknown): value is DesktopUpdateChannel {
  return value === 'stable' || value === 'canary'
}

/**
 * 更新通道偏好：与 Workbench 共用 storage/update-preferences.json 布局。
 * 首次运行时使用安装包默认通道，之后以用户在本机设置中选择的通道为准。
 */
export class UpdatePreferencesStore {
  private readonly filePath: string
  private channelValue: DesktopUpdateChannel

  public constructor(filePath: string, defaultChannel: DesktopUpdateChannel = 'stable') {
    this.filePath = filePath
    this.channelValue = readChannel(filePath, defaultChannel)
  }

  public get channel(): DesktopUpdateChannel {
    return this.channelValue
  }

  public get automaticDownloads(): boolean {
    return true
  }

  public setChannel(channel: DesktopUpdateChannel): void {
    if (!isDesktopUpdateChannel(channel))
      throw new AppError('VALIDATION', `Invalid desktop update channel: ${String(channel)}`)
    if (this.channelValue === channel) return
    const file: UpdatePreferencesFile = {
      version: 2,
      automaticDownloads: true,
      channel,
    }
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeJsonFileAtomicallySync(this.filePath, file)
    this.channelValue = channel
  }
}

function readChannel(filePath: string, defaultChannel: DesktopUpdateChannel): DesktopUpdateChannel {
  const log = Log.tag('UpdatePreferencesStore')
  let source: string
  try {
    source = readFileSync(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultChannel
    log.warn('无法读取更新通道偏好，使用默认通道', { error })
    return defaultChannel
  }
  try {
    const parsed: unknown = JSON.parse(source)
    if (isPlainObject(parsed) && isDesktopUpdateChannel(parsed.channel)) return parsed.channel
    log.warn('更新通道偏好格式无效，使用默认通道', { path: filePath })
  } catch (error) {
    log.warn('更新通道偏好解析失败，使用默认通道', { path: filePath, error })
  }
  return defaultChannel
}
