import { resolve } from 'node:path'
import { isNotUndefined } from '@velaros-ai/core'

import { assertUnattendedShellCommandAllowed } from '../../../../main/agent/context/UnattendedToolPolicy'
import type { ToolContext } from '../../../../main/tools/ToolTypes'
import type { SystemDomainService } from '../domain/Service'
import type { SystemNotificationService } from '../notifications/SystemNotificationService'

interface BuildSystemToolContextArgs {
  abortSignal: AbortSignal
  sessionId: string
  systemDomainService: SystemDomainService
  systemNotificationService?: Pick<SystemNotificationService, 'send'>
  hostSandbox?: ToolContext['hostSandbox']
  allowBackgroundCommands: boolean
  /**
   * 本次执行是否无人值守（后台定时任务）。
   *
   * 只有宿主知道这件事，所以 shell 白名单门装在这一层而不是工具里：工具拿到的
   * `system.runCommand` 已经是**按调用来源收窄过的**那一个，绕不开。
   */
  unattended: boolean
}

/** 将系统领域服务适配为工具上下文可调用的系统能力。 */
class SystemToolContext {
  /** 构建暴露给工具层的系统 API，并自动绑定当前会话。 */
  public buildSystem(args: BuildSystemToolContextArgs): ToolContext['system'] {
    const { abortSignal, sessionId, systemDomainService } = args

    return {
      resolveCommandCwd: (cwd) => resolve(cwd ?? args.hostSandbox?.current.root ?? process.cwd()),
      globalSearch: (options, searchAbortSignal) =>
        systemDomainService.globalSearch(sessionId, options, searchAbortSignal ?? abortSignal),
      listProcesses: (options) => systemDomainService.listProcesses(options),
      listOpenPorts: (options) => systemDomainService.listOpenPorts(options),
      listBackgroundTasks: (options) =>
        systemDomainService.listBackgroundTasks({ ...options, sessionId }),
      terminateBackgroundTask: (request) =>
        systemDomainService.terminateBackgroundTask({ ...request, sessionId }),
      refreshShellEnvironment: () => systemDomainService.refreshShellEnvironment(),
      sendNotification: (request) =>
        args.systemNotificationService?.send(request) ?? {
          sent: false,
          suppressedReason: 'unsupported',
          message: '系统通知服务不可用。',
        },
      openPath: (path: string) => systemDomainService.openPath(path),
      revealPath: (path: string) => systemDomainService.revealPath(path),
      openApplication: (application, options) =>
        systemDomainService.openApplication(application, options),
      // async 不是装饰：门在函数体最前面抛，同步抛会让声明返回 Promise 的 API 从调用栈上
      // 炸出去，`.catch()` 风格的调用方接不住。async 把它归一成 rejection，与签名一致。
      runCommand: async (command: string, options, allowDangerous, commandAbortSignal) => {
        assertUnattendedShellCommandAllowed(args.unattended, command)
        const cwd = options?.cwd ?? args.hostSandbox?.current.root
        const commandOptions = { ...options, sessionId }
        if (isNotUndefined(cwd)) {
          commandOptions.cwd = cwd
        }
        return systemDomainService.runCommand(
          command,
          commandOptions,
          allowDangerous,
          commandAbortSignal ?? abortSignal
        )
      },
      canRefreshShellEnvironment: () => true,
      canStartBackgroundCommands: () => args.allowBackgroundCommands,
    }
  }
}

export { SystemToolContext }
