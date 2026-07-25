import { restoreProjectWorkspaceToolMode } from '@velaros-ai/agent-runtime'
import { isNotUndefined } from '@velaros-ai/core'
import { getSpaceDescriptor } from '@velaros-ai/core/spaces/spaceDescriptors'

import type { SystemDomainService } from '../../system/domain/Service'
import type { SystemNotificationService } from '../../system/notifications/SystemNotificationService'
import type { ToolContext } from '../../tools/ToolTypes'

interface BuildSystemToolContextArgs {
  abortSignal: AbortSignal
  sessionId: string
  systemDomainService: SystemDomainService
  systemNotificationService?: Pick<SystemNotificationService, 'send'>
  codingSession?: ToolContext['codingSession']
  hostSandbox?: ToolContext['hostSandbox']
  allowBackgroundCommands: boolean
}

/** 将系统领域服务适配为工具上下文可调用的系统能力。 */
class SystemToolContext {
  /** 构建暴露给工具层的系统 API，并自动绑定当前会话。 */
  public buildSystem(args: BuildSystemToolContextArgs): ToolContext['system'] {
    const { abortSignal, sessionId, systemDomainService } = args
    const getOverview = (): ReturnType<SystemDomainService['getOverview']> => {
      const overview = systemDomainService.getOverview(sessionId)
      const activeSpace = args.codingSession?.getActiveWorkspaceSpace()

      if (!activeSpace) return overview

      // 空间可组装（宪章 §2）：工作区根只在绑定根的空间保留、站点上下文只在绑定站点的空间保留，
      // 读空间 descriptor 的 binding 派生，不再按枚举硬分派。逐字节等价于按 space 判等。
      const binding = getSpaceDescriptor(activeSpace).binding
      return {
        ...overview,
        activeWorkspaceRoot: binding === 'root' ? overview.activeWorkspaceRoot : null,
        browserSiteContext: binding === 'site' ? overview.browserSiteContext : null,
        workspaceRoots:
          binding === 'root'
            ? overview.workspaceRoots
            : overview.workspaceRoots.map((root) =>
                root.active ? { ...root, active: false } : root
              ),
      }
    }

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
      listWorkspaceRoots: () => getOverview().workspaceRoots,
      // 只添加 root，不自动激活/切换工作区，也不切换工具模式：激活只走「申请整体切换」
      // （需用户批准）或用户手动切换。子 Agent 仅在 Project 身份中可派发。
      addWorkspaceRoot: (path: string) =>
        systemDomainService.addWorkspaceRoot(sessionId, path, { activate: false }),
      removeWorkspaceRoot: (path: string) =>
        systemDomainService.removeWorkspaceRoot(sessionId, path),
      setActiveWorkspaceRoot: (path) => {
        const roots = systemDomainService.setActiveWorkspaceRoot(sessionId, path)
        if (args.codingSession) {
          restoreProjectWorkspaceToolMode(
            args.codingSession,
            '已切换项目工作区，自动恢复项目工具模式'
          )
        }
        return roots
      },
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
