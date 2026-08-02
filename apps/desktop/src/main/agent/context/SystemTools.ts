import { isNotUndefined } from '@velaros-ai/core'

import type { SystemDomainService } from '../../system/domain/Service'
import type { SystemNotificationService } from '../../system/notifications/SystemNotificationService'
import type { ToolContext } from '../../tools/ToolTypes'

interface BuildSystemToolContextArgs {
  abortSignal: AbortSignal
  sessionId: string
  systemDomainService: SystemDomainService
  systemNotificationService?: Pick<SystemNotificationService, 'send'>
  hostSandbox?: ToolContext['hostSandbox']
  allowBackgroundCommands: boolean
}

/** 将系统领域服务适配为工具上下文可调用的系统能力。 */
class SystemToolContext {
  /** 构建暴露给工具层的系统 API，并自动绑定当前会话。 */
  public buildSystem(args: BuildSystemToolContextArgs): ToolContext['system'] {
    const { abortSignal, sessionId, systemDomainService } = args

    return {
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
      runCommand: (command: string, options, allowDangerous, commandAbortSignal) => {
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
export type { BuildSystemToolContextArgs }
