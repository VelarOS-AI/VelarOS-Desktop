import type { ToolWorkspaceApi } from '../../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
} from '../../workspace/domain'

import {
  WorkspaceAuthorization,
  type WorkspaceAuthorizationArgs,
} from './WorkspaceAuthorization'

interface BuildWorkspaceToolContextArgs extends WorkspaceAuthorizationArgs {
  workspaceDomainService: WorkspaceDomainService
  /** Registry for workspace kernel instances — used to expose kernel() on ToolWorkspaceApi. */
  workspaceKernelRegistry: WorkspaceKernelRegistry
}

/**
 * Builds the ToolWorkspaceApi exposed to tools.
 *
 * Authorization is delegated to WorkspaceAuthorization; this class keeps the main workspace
 * capability surface easy to scan.
 */
class WorkspaceToolContext {
  constructor(private readonly authorization = new WorkspaceAuthorization()) {}

  public buildWorkspace(args: BuildWorkspaceToolContextArgs): ToolWorkspaceApi {
    const authorization = this.authorization.build(args)

    return {
      getRootPath: () => args.workspaceDomainService.getRootPath(),
      runInDirectory: (path, action) =>
        args.workspaceRootService.runWithRootOverride(args.sessionId, path, action),
      kernel: () => {
        // getRootPath() reads from AsyncLocalStorage, so this correctly
        // returns the overridden root when called inside runInDirectory().
        const rootPath = args.workspaceDomainService.getRootPath()
        return args.workspaceKernelRegistry.getOrCreate(rootPath)
      },
      prepareWorkspaceSwitch: authorization.prepareWorkspaceSwitch,
      prepareMutationWorkspace: authorization.prepareMutationWorkspace,
      listFiles: (options) => args.workspaceDomainService.listFiles(options),
      findFiles: (options) => args.workspaceDomainService.findFiles(options),
      getProjectInfo: () => args.workspaceDomainService.getProjectInfo(),
      runVerificationPlan: (options, abortSignal) =>
        args.workspaceDomainService.runVerificationPlan(options, abortSignal),
      readFile: (path, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFile(path, startLine, endLine, maxChars, args.sessionId),
      readFiles: (paths, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFiles(paths, startLine, endLine, maxChars, args.sessionId),
      searchInFiles: (options) => args.workspaceDomainService.searchInFiles(options),
      getGitStatus: () => args.workspaceDomainService.getGitStatus(),
      listChangedFiles: () => args.workspaceDomainService.listChangedFiles(),
      getGitDiff: (options) => args.workspaceDomainService.getGitDiff(options),
      runCommand: (command, options, allowDangerous) =>
        args.workspaceDomainService.runCommand(command, options, allowDangerous),
    }
  }
}

export { WorkspaceToolContext }
export type { BuildWorkspaceToolContextArgs }
export { WorkspaceToolContext as AgentWorkspaceToolContextHelper }
