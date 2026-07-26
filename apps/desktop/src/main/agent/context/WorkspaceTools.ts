import type { ApprovalPort } from '@velaros-ai/core/tool-contract'
import { withApprovalContext } from '@velaros-ai/workspace/velaros'

import type { DesktopToolWorkspaceApi } from '../../tools/ToolTypes'
import type {
  DesktopWorkspaceAuthorizationArgs,
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../../workspace/domain'
import { DesktopWorkspaceAuthorization } from '../../workspace/domain'

interface BuildWorkspaceToolContextArgs extends DesktopWorkspaceAuthorizationArgs {
  abortSignal: AbortSignal
  /** 当前执行的审批端口；Workspace mutation 只能在这个动态作用域内运行。 */
  approval: ApprovalPort
  /** 桌面根服务具体面（授权端口之外仍需 runWithRootOverride 等宿主方法）。 */
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  /** 工作区内核实例注册表，用于向工具工作区接口暴露内核访问能力。 */
  workspaceKernelRegistry: WorkspaceKernelRegistry
}

/**
 * 构造暴露给工具的工作区接口。
 *
 * 授权逻辑委派给工作区授权器；本类只保留主要工作区能力表面，便于扫读。
 */
class WorkspaceToolContext {
  constructor(private readonly authorization = new DesktopWorkspaceAuthorization()) {}

  public buildWorkspace(args: BuildWorkspaceToolContextArgs): DesktopToolWorkspaceApi {
    const authorization = this.authorization.build(args)

    return {
      getRootPath: () => args.workspaceDomainService.getRootPath(),
      listRoots: () => args.workspaceRootService.listRoots(args.sessionId),
      runInDirectory: (path, action) =>
        args.workspaceRootService.runWithRootOverride(args.sessionId, path, action),
      runWithApproval: (action) =>
        withApprovalContext(
          {
            approval: args.approval,
            abortSignal: args.abortSignal,
          },
          action
        ),
      kernel: () => {
        // 根路径读取来自异步本地存储，因此在目录覆写内部调用时，
        // 可以正确返回覆写后的根路径。
        const rootPath = args.workspaceDomainService.getRootPath()
        return args.workspaceKernelRegistry.getOrCreate(rootPath)
      },
      kernelForRoot: (rootPath) => args.workspaceKernelRegistry.getOrCreate(rootPath),
      prepareMutationWorkspace: authorization.prepareMutationWorkspace,
      listFiles: (options) => args.workspaceDomainService.listFiles(options),
      findFiles: (options) => args.workspaceDomainService.findFiles(options),
      getProjectInfo: () => args.workspaceDomainService.getProjectInfo(),
      getProjectInfoForRoot: (rootPath) =>
        args.workspaceDomainService.getProjectInfoForRoot(rootPath),
      runVerificationPlan: (options, abortSignal) =>
        args.workspaceDomainService.runVerificationPlan(options, abortSignal ?? args.abortSignal),
      readFile: (path, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFile(path, startLine, endLine, maxChars, args.sessionId),
      readFiles: (paths, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFiles(paths, startLine, endLine, maxChars, args.sessionId),
      searchInFiles: (options) => args.workspaceDomainService.searchInFiles(options),
      getGitStatus: () => args.workspaceDomainService.getGitStatus(),
      listChangedFiles: () => args.workspaceDomainService.listChangedFiles(),
      getGitDiff: (options) => args.workspaceDomainService.getGitDiff(options),
      runCommand: (command, options, allowDangerous, abortSignal) =>
        args.workspaceDomainService.runCommand(
          command,
          { ...options, sessionId: args.sessionId },
          allowDangerous,
          abortSignal ?? args.abortSignal
        ),
    }
  }
}

export { WorkspaceToolContext }
export type { BuildWorkspaceToolContextArgs }
