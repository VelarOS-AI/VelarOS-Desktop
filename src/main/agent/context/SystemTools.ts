import type { SystemDomainService } from '../../system/domain/Service'
import type { ToolContext } from '../../tools/ToolTypes'

import { restoreProjectWorkspaceToolMode } from './ToolCategoryModeSync'

interface BuildSystemToolContextArgs {
  abortSignal: AbortSignal
  sessionId: string
  systemDomainService: SystemDomainService
  codingSession?: ToolContext['codingSession']
  hostSandbox?: ToolContext['hostSandbox']
}

/** 将系统领域服务适配为工具上下文可调用的系统能力。 */
class SystemToolContext {
  /** 构建暴露给工具层的系统 API，并自动绑定当前会话。 */
  public buildSystem(args: BuildSystemToolContextArgs): ToolContext['system'] {
    const { abortSignal, sessionId, systemDomainService } = args
    return {
      getOverview: () => systemDomainService.getOverview(sessionId),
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
      listCommandRuns: (options) =>
        systemDomainService.listCommandRuns({ ...options, sessionId }),
      listBackgroundTasks: (options) =>
        systemDomainService.listBackgroundTasks({ ...options, sessionId }),
      terminateBackgroundTask: (request) =>
        systemDomainService.terminateBackgroundTask({ ...request, sessionId }),
      listWorkspaceRoots: () => systemDomainService.listWorkspaceRoots(sessionId),
      addWorkspaceRoot: (path: string) => {
        const roots = systemDomainService.addWorkspaceRoot(sessionId, path)
        if (args.codingSession) {
          restoreProjectWorkspaceToolMode(
            args.codingSession,
            '已加入项目工作区，自动恢复项目工具模式'
          )
        }
        return roots
      },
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
      canStartBackgroundCommands: () => true,
    }
  }
}

export { SystemToolContext }
export type { BuildSystemToolContextArgs }
