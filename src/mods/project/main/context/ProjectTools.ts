import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import type { ApprovalPort } from '@velaros-ai/agent/tool-contract'
import { withProjectApproval } from '@velaros-ai/project/composition'

import { assertUnattendedShellCommandAllowed } from '../../../../main/agent/unattended/UnattendedToolPolicy'
import type { DesktopToolProjectApi } from '../../../../main/tools/ToolTypes'
import { desktopProjectCodeQuery } from '../code/ProjectCodeQuery'
import { codeIntelligenceService } from '../code/Runtime'
import type {
  DesktopProjectAuthorizationArgs,
  ProjectKernelRegistry,
  WorkspaceDomainService,
} from '../domain'
import { DesktopProjectAuthorization } from '../domain'

interface BuildProjectToolContextArgs extends DesktopProjectAuthorizationArgs {
  abortSignal: AbortSignal
  /** 当前执行的审批端口；Project mutation 只能在这个动态作用域内运行。 */
  approval: ApprovalPort
  /** 本次执行是否无人值守；与 system 面同一条 shell 白名单门（project:run 也是任意命令逃逸口）。 */
  unattended: boolean
  /** 桌面根服务具体面（授权端口之外仍需 runWithRootOverride 等宿主方法）。 */
  workspaceRootService: WorkspaceRootServiceApi
  workspaceDomainService: WorkspaceDomainService
  /** Project 内核实例注册表，用于向工具接口暴露内核访问能力。 */
  workspaceKernelRegistry: ProjectKernelRegistry
}

/**
 * 构造暴露给工具的 Project 接口。
 *
 * 授权逻辑委派给项目授权器；本类只保留 Project 能力表面。
 */
class ProjectToolContextBuilder {
  constructor(private readonly authorization = new DesktopProjectAuthorization()) {}

  public buildProject(args: BuildProjectToolContextArgs): DesktopToolProjectApi {
    const authorization = this.authorization.build(args)

    return {
      getRootPath: () => args.workspaceDomainService.getRootPath(),
      runInDirectory: (path, action) =>
        args.workspaceRootService.runWithRootOverride(args.sessionId, path, action),
      runWithApproval: (action) =>
        withProjectApproval(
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
      prepareMutation: authorization.prepareProjectMutation,
      readFile: (path, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFile(path, startLine, endLine, maxChars, args.sessionId),
      readFiles: (paths, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFiles(paths, startLine, endLine, maxChars, args.sessionId),
      // async 与 system 面同理：门要以 rejection 出现，不能从声明返回 Promise 的 API 同步炸出去。
      runCommand: async (command, options, allowDangerous, abortSignal) => {
        assertUnattendedShellCommandAllowed(args.unattended, command)
        return args.workspaceDomainService.runCommand(
          command,
          { ...options, sessionId: args.sessionId },
          allowDangerous,
          abortSignal ?? args.abortSignal
        )
      },
      queryCode: desktopProjectCodeQuery,
      codeAnalysisAvailable: () =>
        codeIntelligenceService.isProjectEnabled(args.workspaceDomainService.getRootPath()),
    }
  }
}

export { ProjectToolContextBuilder }
