import type { SystemDomainService } from '../../system/domain/Service'
import type { ToolContext } from '../../tools/ToolTypes'

interface BuildSystemToolContextArgs {
  sessionId: string
  systemDomainService: SystemDomainService
}

/** 将系统领域服务适配为工具上下文可调用的系统能力。 */
class SystemToolContext {
  /** 构建暴露给工具层的系统 API，并自动绑定当前会话。 */
  public buildSystem(args: BuildSystemToolContextArgs): ToolContext['system'] {
    const { sessionId, systemDomainService } = args
    return {
      getOverview: () => systemDomainService.getOverview(sessionId),
      inspectEnvironment: (commands?: string[]) =>
        systemDomainService.inspectEnvironment(sessionId, commands),
      globalSearch: (options) => systemDomainService.globalSearch(sessionId, options),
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
      rescanProjectDiscovery: () => systemDomainService.rescanProjectDiscovery(sessionId),
      listProcesses: (options) => systemDomainService.listProcesses(options),
      listOpenPorts: (options) => systemDomainService.listOpenPorts(options),
      listCommandRuns: (options) => systemDomainService.listCommandRuns(options),
      listBackgroundTasks: (options) => systemDomainService.listBackgroundTasks(options),
      listWorkspaceRoots: () => systemDomainService.listWorkspaceRoots(sessionId),
      addWorkspaceRoot: (path: string) => systemDomainService.addWorkspaceRoot(sessionId, path),
      removeWorkspaceRoot: (path: string) =>
        systemDomainService.removeWorkspaceRoot(sessionId, path),
      setActiveWorkspaceRoot: (path) => systemDomainService.setActiveWorkspaceRoot(sessionId, path),
      refreshShellEnvironment: () => systemDomainService.refreshShellEnvironment(),
      getSystemToolPromptHints: () => systemDomainService.getSystemToolPromptHints(),
      createSystemToolInstallSuggestion: (input) =>
        systemDomainService.createSystemToolInstallSuggestion(input),
      installSystemTool: (request) => systemDomainService.installSystemTool(request),
      openPath: (path: string) => systemDomainService.openPath(path),
      revealPath: (path: string) => systemDomainService.revealPath(path),
      openApplication: (application, options) =>
        systemDomainService.openApplication(application, options),
      runCommand: (command: string, options, allowDangerous) =>
        systemDomainService.runCommand(command, options, allowDangerous),
      canRefreshShellEnvironment: () => true,
      canStartBackgroundCommands: () => true,
    }
  }
}

export { SystemToolContext }
export type { BuildSystemToolContextArgs }
