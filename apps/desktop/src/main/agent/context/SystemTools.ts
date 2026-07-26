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
    const getOverview = (): ReturnType<SystemDomainService['getOverview']> =>
      systemDomainService.getOverview(sessionId)

    return {
      getOverview,
      inspectEnvironment: (commands?: string[]) =>
        systemDomainService.inspectEnvironment(sessionId, commands),
      globalSearch: (options, searchAbortSignal) =>
        systemDomainService.globalSearch(sessionId, options, searchAbortSignal ?? abortSignal),
      getSystemMetrics: () => systemDomainService.getSystemMetrics(),
      discoverProjects: (options) => systemDomainService.discoverProjects(sessionId, options),
      listRecentProjects: (options) => systemDomainService.listRecentProjects(sessionId, options),
      inferActiveProject: (options) => systemDomainService.inferActiveProject(sessionId, options),
      getProjectContext: (options) => systemDomainService.getProjectContext(sessionId, options),
      readRecentLogs: (options) => systemDomainService.readRecentLogs(sessionId, options),
      associateProcessesWithProjects: (options) =>
        systemDomainService.associateProcessesWithProjects(sessionId, options),
      summarizeCurrentDevEnvironment: (options) =>
        systemDomainService.summarizeCurrentDevEnvironment(sessionId, options),
      diagnoseDevRuntime: (options) => systemDomainService.diagnoseDevRuntime(sessionId, options),
      listProcesses: (options) => systemDomainService.listProcesses(options),
      listOpenPorts: (options) => systemDomainService.listOpenPorts(options),
      listCommandRuns: (options) => systemDomainService.listCommandRuns({ ...options, sessionId }),
      listBackgroundTasks: (options) =>
        systemDomainService.listBackgroundTasks({ ...options, sessionId }),
      terminateBackgroundTask: (request) =>
        systemDomainService.terminateBackgroundTask({ ...request, sessionId }),
      refreshShellEnvironment: () => systemDomainService.refreshShellEnvironment(),
      getSystemToolPromptHints: () => systemDomainService.getSystemToolPromptHints(),
      createSystemToolInstallSuggestion: (input) =>
        systemDomainService.createSystemToolInstallSuggestion(input),
      installSystemTool: (request) => systemDomainService.installSystemTool(request),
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
