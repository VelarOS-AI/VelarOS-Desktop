import {
  IpcChannel,
  type SystemBackgroundTaskRecord,
  type SystemConsoleOutputEvent,
} from '@velaros/ipc'

import { isTrue } from '@velaros-ai/velaros/core'
import { type TimerLease, TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'
import type { ShellBackgroundTaskRecord } from '@velaros-ai/velaros/execution/contracts'

import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import { withResolvedDesktopSession } from '../windows/native'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

interface BackgroundTasksIpcOptions {
  shells: ShellHostRegistryApi
  roots: Pick<WorkspaceRootServiceApi, 'getExecutionRootPath'>
}

/**
 * 后台任务页、侧栏与命令台：按会话列出、停下后台任务，命令台的起命令与控制台读写，并广播任务的起停；
 * 带控制台的任务的新输出攒一小会儿按任务合并后推给命令台。
 */
class BackgroundTasksIpc extends IpcEndpoint implements IpcAdapter {
  /** 控制台新输出攒多少毫秒发一批：终端刷屏时一段一条消息会把 IPC 挤满。 */
  private static readonly ConsoleOutputBatchMs = 16

  private readonly timers = new TimerScope({ name: 'BackgroundTasksIpc' })
  /** 还没发出去的控制台输出，按任务合并。 */
  private readonly pendingOutput = new Map<string, SystemConsoleOutputEvent>()
  private flushLease?: TimerLease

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
    this.handleResult(IpcChannel.System_ResizeConsole, (event, request) =>
      shells.resizeConsole(withResolvedDesktopSession(event, request))
    )
    this.onRelease(
      shells.addBackgroundTasksListener((change) =>
        typedIpc.renderer.broadcast(IpcChannel.System_BackgroundTasksChanged, change)
      )
    )
    this.onRelease(shells.addConsoleOutputListener((output) => this.queueConsoleOutput(output)))
    this.onRelease(() => {
      this.flushLease?.cancel()
      this.flushLease = undefined
      this.pendingOutput.clear()
    })
  }

  /** 同一任务接连几段并成一段（cursor 取最后一段的），攒满一批一起发。 */
  private queueConsoleOutput(output: SystemConsoleOutputEvent): void {
    const pending = this.pendingOutput.get(output.taskId)
    this.pendingOutput.set(
      output.taskId,
      pending ? { ...output, text: pending.text + output.text } : output
    )
    this.flushLease ??= this.timers.after(BackgroundTasksIpc.ConsoleOutputBatchMs, () =>
      this.flushConsoleOutput()
    )
  }

  private flushConsoleOutput(): void {
    this.flushLease = undefined
    for (const output of this.pendingOutput.values())
      typedIpc.renderer.broadcast(IpcChannel.System_ConsoleOutput, output)
    this.pendingOutput.clear()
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
