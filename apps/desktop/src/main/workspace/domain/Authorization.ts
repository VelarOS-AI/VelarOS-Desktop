import { dirname, isAbsolute, relative, resolve } from 'node:path'

import type {
  WorkspaceAuthorizationDecision,
  WorkspaceAutoApprovalNotice,
  WorkspaceMutationAuthorizationInput,
  WorkspaceMutationAuthorizationScope,
} from '@velaros-ai/workspace'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'

import type { WorkspaceRootService } from './Roots'

type DesktopWorkspaceAuthorizationRootPort = Pick<
  WorkspaceRootService,
  | 'findProjectRootForPath'
  | 'getActiveRootPath'
  | 'getExecutionRootPath'
  | 'resolveWorkspaceAuthorizationRootPath'
  | 'resolveWorkspaceRootPath'
>

interface DesktopWorkspaceAuthorizationArgs {
  sessionId: string
  codingSession?: {
    getActiveCapabilityScope: () => string
  }
  workspaceRootService: DesktopWorkspaceAuthorizationRootPort
}

type WorkspaceAuthorizationApi = {
  prepareMutationWorkspace: (
    input: WorkspaceMutationAuthorizationInput
  ) => Promise<WorkspaceAuthorizationDecision>
}

function isSameOrChildPath(rootPath: string, targetPath: string): boolean {
  const pathFromRoot = relative(resolve(rootPath), resolve(targetPath))
  return pathFromRoot === '' || (!pathFromRoot.startsWith('..') && !isAbsolute(pathFromRoot))
}

/**
 * Desktop 产品层的工作区授权策略。
 *
 * Workspace 包只定义能力契约与工具实现；是否允许当前产品会话写入某个 root，
 * 由 Desktop 组装根根据自己的能力作用域和会话绑定决定。
 */
class DesktopWorkspaceAuthorization {
  public build(args: DesktopWorkspaceAuthorizationArgs): WorkspaceAuthorizationApi {
    return {
      prepareMutationWorkspace: (input) => this.prepareMutationWorkspace(args, input),
    }
  }

  private async prepareMutationWorkspace(
    args: DesktopWorkspaceAuthorizationArgs,
    input: WorkspaceMutationAuthorizationInput
  ): Promise<WorkspaceAuthorizationDecision> {
    const rootPath = args.workspaceRootService.resolveWorkspaceAuthorizationRootPath(
      args.sessionId,
      this.resolveMutationAuthorizationPath(args, input)
    )
    const activeRoot = args.workspaceRootService.getActiveRootPath(args.sessionId)
    const executionRoot = this.resolveExecutionRootPath(args)
    const alreadyAuthorized =
      (activeRoot != null && isSameOrChildPath(activeRoot, rootPath)) ||
      (executionRoot != null && isSameOrChildPath(executionRoot, rootPath))

    if (alreadyAuthorized) return this.buildDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: true,
        authorizationScope: 'workspace',
        message: '目标工作区已经由当前会话授权，工作区能力可直接执行。',
      })

    return this.buildDecision({
      approved: false,
      rootPath,
      switched: false,
      alreadyAuthorized: false,
      authorizationScope: 'workspace',
      message: `目标工作区未绑定到当前会话，Desktop 不允许 Agent 自行切换项目。${this.describeInactiveRootNextStep(args)}`,
    })
  }

  private describeInactiveRootNextStep(args: DesktopWorkspaceAuthorizationArgs): string {
    const activeScope = args.codingSession?.getActiveCapabilityScope()
    return spaceRegistry.resolve(activeScope)?.binding === 'root'
      ? '请从当前 Project 会话派发绑定目标项目的子 Agent，或由用户手动打开对应项目会话。'
      : '当前能力作用域不能跨项目执行；请由用户打开对应 Project 会话。'
  }

  private buildDecision(input: {
    approved: boolean
    rootPath: string
    switched: boolean
    alreadyAuthorized: boolean
    rejectionMessage?: LooseOptional<string>
    deferred?: boolean
    message: string
    workspaceAutoApprovalNotice?: LooseOptional<WorkspaceAutoApprovalNotice>
    autoApproved?: boolean
    authorizationScope?: WorkspaceMutationAuthorizationScope
  }): WorkspaceAuthorizationDecision {
    return {
      approved: input.approved,
      rootPath: input.rootPath,
      switched: input.switched,
      alreadyAuthorized: input.alreadyAuthorized,
      rejectionMessage: input.rejectionMessage ?? null,
      deferred: !!input.deferred,
      message: input.message,
      ...(input.workspaceAutoApprovalNotice != null
        ? { workspaceAutoApprovalNotice: input.workspaceAutoApprovalNotice }
        : {}),
      autoApproved: !!input.autoApproved,
      authorizationScope: input.authorizationScope,
    }
  }

  private resolveExecutionRootPath(args: DesktopWorkspaceAuthorizationArgs): Nullable<string> {
    try {
      return args.workspaceRootService.getExecutionRootPath(args.sessionId)
    } catch {
      return null
    }
  }

  private resolveMutationAuthorizationPath(
    args: DesktopWorkspaceAuthorizationArgs,
    input: WorkspaceMutationAuthorizationInput
  ): string | undefined {
    const cwd = input.cwd?.trim()
    const targetPath = input.targetPath?.trim()
    if (!targetPath) return cwd

    if (isAbsolute(targetPath)) {
      const resolvedTargetPath = resolve(targetPath)
      const projectRoot = args.workspaceRootService.findProjectRootForPath(
        args.sessionId,
        resolvedTargetPath
      )
      return projectRoot ?? dirname(resolvedTargetPath)
    }

    if (!cwd) return targetPath

    return resolve(
      args.workspaceRootService.resolveWorkspaceRootPath(args.sessionId, cwd),
      targetPath
    )
  }
}

export { DesktopWorkspaceAuthorization }
export type {
  DesktopWorkspaceAuthorizationArgs,
  DesktopWorkspaceAuthorizationRootPort,
  WorkspaceAuthorizationApi,
}
