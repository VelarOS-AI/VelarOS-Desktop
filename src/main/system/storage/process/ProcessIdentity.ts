import { execFileSync } from 'node:child_process'

import type { SystemBackgroundTaskStatus } from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

const MAX_PROCESS_START_TIME_BUFFER = 32 * 1024
const log = Log.tag('ProcessIdentityStore')

interface BackgroundTaskProcessController {
  captureProcessStartedAt(pid: number): Nullable<string>
  resolveStatus(pid: number, expectedStartedAt: Nullable<string>): SystemBackgroundTaskStatus
  terminate(pid: number, signal: NodeJS.Signals): void
}

/**
 * 后台任务进程身份采样器。
 *
 * pid 只能说明“现在有一个进程占着这个数字”，不能证明它仍是当初启动的后台任务。
 * 在支持 `ps lstart` 的平台上记录启动时间，并在查询/终止前校验 pid + startTime。
 */
class ProcessIdentityStore implements BackgroundTaskProcessController {
  public captureProcessStartedAt(pid: number): Nullable<string> {
    const commandSpec = platformCompatibility.getProcessStartTimeCommandSpec(pid)
    if (!commandSpec) return null

    try {
      const output = execFileSync(commandSpec.file, commandSpec.args, {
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
    const killPid = platformCompatibility.getProcessKillPid(pid)
    try {
      process.kill(killPid, signal)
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

    process.kill(pid, signal)
  }

  private resolvePidExistence(pid: number): SystemBackgroundTaskStatus {
    try {
      process.kill(pid, 0)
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
