import type { SystemBackgroundTaskStatus } from '@velaros-ai/system'
import {
  captureSystemProcessIdentity,
  getManagedSystemProcess,
  resolveSystemProcessStatus,
} from '@velaros-ai/system/execution'

import { userFacingError } from '@shared/errors/UserFacingError'

type Awaitable<T> = T | Promise<T>

interface BackgroundTaskProcessController {
  captureProcessStartedAt(pid: number): Awaitable<Nullable<string>>
  resolveStatus(
    pid: number,
    expectedStartedAt: Nullable<string>
  ): Awaitable<SystemBackgroundTaskStatus>
  terminate(
    pid: number,
    signal: NodeJS.Signals,
    expectedStartedAt?: LooseOptional<string>
  ): Awaitable<void>
}

/** 通过受管生命周期和不可变执行身份确认终止权限。 */
class ProcessIdentityStore implements BackgroundTaskProcessController {
  public captureProcessStartedAt(pid: number): Promise<Nullable<string>> {
    return captureSystemProcessIdentity(pid)
  }

  public resolveStatus(
    pid: number,
    expectedStartedAt: Nullable<string>
  ): Promise<SystemBackgroundTaskStatus> {
    return resolveSystemProcessStatus(pid, expectedStartedAt)
  }

  public async terminate(
    pid: number,
    signal: NodeJS.Signals,
    expectedStartedAt?: LooseOptional<string>
  ): Promise<void> {
    const owned = getManagedSystemProcess(pid)
    if (!expectedStartedAt || !owned || owned.identity !== expectedStartedAt) {
      throw userFacingError('PERMISSION', '无法确认后台进程的受管身份，已拒绝终止当前 PID。', {
        key: 'errors.command.processIdentityUnverified',
      })
    }
    if (owned.exited) return
    if (!(await owned.stop(signal))) {
      throw userFacingError('PLATFORM', '后台进程终止未在期限内确认；请检查进程清理状态。', {
        key: 'errors.command.processStopTimeout',
      })
    }
  }
}

export const processIdentityStore = new ProcessIdentityStore()
export type { BackgroundTaskProcessController }
