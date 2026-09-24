import { isTrue } from '@velaros-ai/core'
import type { ShellBackgroundTaskRecord } from '@velaros-ai/velaros/shell/contracts'
import { IpcChannel, type SystemBackgroundTaskRecord } from '@velaros/ipc'
import { IpcEndpoint, type IpcAdapter, typedIpc } from './'
import { withResolvedDesktopSession } from '../windows/native'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'

interface BackgroundTasksIpcOptions {
  shells: ShellHostRegistryApi
  roots: Pick<WorkspaceRootServiceApi, 'getExecutionRootPath'>
}

/** 后台任务页、侧栏与命令台：按会话列出、停下后台任务，命令台的起命令与控制台读写，并广播任务的起停。 */
class BackgroundTasksIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly options: BackgroundTasksIpcOptions) {
    super()
  }

  protected registerHandlers(): void {
    const { shells, roots } = this.options
    this.handleResult(IpcChannel.System_ListBackgroundTasks, async (event, request) => {
      // 后台任务页与侧栏一次问一批会话；只问一个时没给会话就用发送窗口的。
      const query = request?.sessionIds?.length
        ? request
        : withResolvedDesktopSession(event, request)
      return (await shells.listBackgroundTasks(query)).map(withoutOutput)
    })
    this.handleResult(IpcChannel.System_TerminateBackgroundTask, (event, request) => {
      const { taskId, sessionId, force } = withResolvedDesktopSession(event, request)
      return shells.terminateBackgroundTask({ taskId, sessionId, force: isTrue(force) })
    })
    this.handleResult(IpcChannel.System_TerminateSessionBackgroundTasks, (event, request) => {
      const { sessionId, force } = withResolvedDesktopSession(event, request)
      return shells.terminateSessionBackgroundTasks(sessionId, isTrue(force))
    })
    this.handleResult(IpcChannel.System_StartConsoleCommand, async (event, request) => {
      const { sessionId, command } = withResolvedDesktopSession(event, request)
      const started = await shells.startConsoleCommand({
        sessionId,
        command,
        cwd: roots.getExecutionRootPath(sessionId),
      })
      return { ...started, task: withoutOutput(started.task) }
    })
    this.handleResult(IpcChannel.System_ReadConsoleOutput, (event, request) =>
      shells.readConsoleOutput(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.System_WriteConsoleInput, (event, request) =>
      shells.writeConsoleInput(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.System_InterruptConsole, (event, request) =>
      shells.interruptConsole(withResolvedDesktopSession(event, request))
    )
    this.onRelease(
      shells.addBackgroundTasksListener((change) =>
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
export function createBackgroundTasksIpc(options: BackgroundTasksIpcOptions): IpcAdapter {
  return new BackgroundTasksIpc(options)
}
