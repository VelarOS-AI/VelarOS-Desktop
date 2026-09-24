import { isTrue } from '@velaros-ai/core'
import type { ShellBackgroundTaskRecord } from '@velaros-ai/velaros/shell/contracts'
import { IpcChannel, type SystemBackgroundTaskRecord } from '@velaros/ipc'
import { IpcEndpoint, type IpcAdapter, typedIpc } from './'
import { withResolvedDesktopSession } from '../windows/native'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'

/** 后台任务页、侧栏与命令台：按会话列出、停下后台任务，并广播任务的起停。 */
class BackgroundTasksIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly shells: ShellHostRegistryApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.System_ListBackgroundTasks, async (event, request) => {
      // 后台任务页与侧栏一次问一批会话；只问一个时没给会话就用发送窗口的。
      const query = request?.sessionIds?.length
        ? request
        : withResolvedDesktopSession(event, request)
      return (await this.shells.listBackgroundTasks(query)).map(withoutOutput)
    })
    this.handleResult(IpcChannel.System_TerminateBackgroundTask, (event, request) => {
      const { taskId, sessionId, force } = withResolvedDesktopSession(event, request)
      return this.shells.terminateBackgroundTask({ taskId, sessionId, force: isTrue(force) })
    })
    this.handleResult(IpcChannel.System_TerminateSessionBackgroundTasks, (event, request) => {
      const { sessionId, force } = withResolvedDesktopSession(event, request)
      return this.shells.terminateSessionBackgroundTasks(sessionId, isTrue(force))
    })
    this.onRelease(
      this.shells.addBackgroundTasksListener((change) =>
        typedIpc.renderer.broadcast(IpcChannel.System_BackgroundTasksChanged, change)
      )
    )
  }
}

/** 列表不带任务的输出：那段最长五百万字，界面用不着。 */
function withoutOutput({
  recentOutput: _output,
  ...task
}: ShellBackgroundTaskRecord): SystemBackgroundTaskRecord {
  return task
}

/** 后台任务 IPC 由应用注册器统一安装和释放。 */
export function createBackgroundTasksIpc(shells: ShellHostRegistryApi): IpcAdapter {
  return new BackgroundTasksIpc(shells)
}
