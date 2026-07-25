import { execFileSync } from 'node:child_process'

import { isObject,Log, toNullable } from '@velaros-ai/core'
import type { SystemBackgroundTaskStatus } from '@velaros-ai/core/types'
import {
  PlatformCompatibility,
  platformCompatibility,
} from '@velaros-ai/core/utils/PlatformCompatibilityHelper'

const MAX_PROCESS_START_TIME_BUFFER = 32 * 1024
const log = Log.tag('ProcessIdentityStore')

interface BackgroundTaskProcessController {
  captureProcessStartedAt(pid: number): Nullable<string>
  resolveStatus(pid: number, expectedStartedAt: Nullable<string>): SystemBackgroundTaskStatus
  terminate(pid: number, signal: NodeJS.Signals): void
}

interface ProcessIdentityStoreOptions {
  platform?: NodeJS.Platform
  execFileSync?: typeof execFileSync
  kill?: typeof process.kill
}

/**
 * 后台任务进程身份采样器。
 *
 * pid 只能说明“现在有一个进程占着这个数字”，不能证明它仍是当初启动的后台任务。
 * 在支持 `ps lstart` 的平台上记录启动时间，并在查询/终止前校验 pid + startTime。
 */
class ProcessIdentityStore implements BackgroundTaskProcessController {
  private readonly platform: NodeJS.Platform
  private readonly platformTools: PlatformCompatibility
  private readonly execFileSync: typeof execFileSync
  private readonly kill: typeof process.kill

  constructor(options: ProcessIdentityStoreOptions = {}) {
    this.platform = options.platform ?? platformCompatibility.getPlatform()
    this.platformTools = new PlatformCompatibility({ platform: this.platform, env: process.env })
    this.execFileSync = options.execFileSync ?? execFileSync
    this.kill = options.kill ?? process.kill
  }

  public captureProcessStartedAt(pid: number): Nullable<string> {
    const commandSpec = this.platformTools.getProcessStartTimeCommandSpec(pid)
    if (!commandSpec) return null

    try {
      const output = this.execFileSync(commandSpec.file, commandSpec.args, {
        encoding: 'utf8',
        maxBuffer: MAX_PROCESS_START_TIME_BUFFER,
      })
      return toNullable(output.trim())
    } catch (error) {
      log.debug('读取进程启动时间失败', { pid, error })
      return null
    }
  }

  public resolveStatus(
    pid: number,
    expectedStartedAt: Nullable<string>
  ): SystemBackgroundTaskStatus {
    const existence = this.resolvePidExistence(pid)
    if (existence !== 'running') return existence

    if (!expectedStartedAt) return 'running'

    const currentStartedAt = this.captureProcessStartedAt(pid)
    if (!currentStartedAt) return 'unknown'

    return currentStartedAt === expectedStartedAt ? 'running' : 'exited'
  }

  public terminate(pid: number, signal: NodeJS.Signals): void {
    const treeKillSpec = this.platformTools.getProcessTreeKillCommandSpec(pid, signal)
    if (treeKillSpec) {
      this.execFileSync(treeKillSpec.file, treeKillSpec.args, { stdio: 'ignore' })
      return
    }

    const killPid = this.platformTools.getProcessKillPid(pid)
    try {
      this.kill(killPid, signal)
      return
    } catch (error) {
      if (killPid === pid) throw error
      log.debug('终止后台进程组失败，回退到进程 pid', {
        pid,
        killPid,
        signal,
        error,
      })
    }

    this.kill(pid, signal)
  }

  private resolvePidExistence(pid: number): SystemBackgroundTaskStatus {
    try {
      this.kill(pid, 0)
      return 'running'
    } catch (error) {
      if (isObject(error) && error) {
        const code = String((error as { code?: unknown }).code)
        switch (code) {
          case 'ESRCH':
            return 'exited'
          case 'EPERM':
            return 'running'
          default:
            break
        }
      }

      log.debug('探测进程存在性失败', { pid, error })
      return 'unknown'
    }
  }
}

export const processIdentityStore = new ProcessIdentityStore()
export { ProcessIdentityStore }
export type { BackgroundTaskProcessController }
