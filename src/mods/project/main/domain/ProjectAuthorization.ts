import { dirname, isAbsolute, relative, resolve } from 'node:path'

import type { WorkspaceRootService } from '@main/host/workspaces/WorkspaceBindingService'
import { toNullable } from '@velaros-ai/core'
import type {
  ProjectAuthorizationDecision,
  ProjectAutoApprovalNotice,
  ProjectMutationAuthorizationInput,
  ProjectMutationAuthorizationScope,
} from '@velaros-ai/project'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'

type DesktopProjectAuthorizationRootPort = Pick<
  WorkspaceRootService,
  | 'findProjectRootForPath'
  | 'getActiveRootPath'
  | 'getExecutionRootPath'
  | 'resolveProjectAuthorizationRootPath'
  | 'resolveWorkspaceRootPath'
>

interface DesktopProjectAuthorizationArgs {
  sessionId: string
  codingSession?: {
    getActiveCapabilityScope: () => string
  }
  workspaceRootService: DesktopProjectAuthorizationRootPort
}

type ProjectAuthorizationApi = {
  prepareProjectMutation: (
    input: ProjectMutationAuthorizationInput
  ) => Promise<ProjectAuthorizationDecision>
}

function isSameOrChildPath(rootPath: string, targetPath: string): boolean {
  const pathFromRoot = relative(resolve(rootPath), resolve(targetPath))
  return pathFromRoot === '' || (!pathFromRoot.startsWith('..') && !isAbsolute(pathFromRoot))
}

/**
 * Desktop 产品层的项目变更授权策略。
 *
 * Project 包只定义能力契约与工具实现；是否允许当前产品会话写入某个项目 root，
 * 由 Desktop 组合根根据能力作用域和会话绑定决定。
 */
class DesktopProjectAuthorization {
  public build(args: DesktopProjectAuthorizationArgs): ProjectAuthorizationApi {
    return {
      prepareProjectMutation: (input) => this.prepareProjectMutation(args, input),
    }
  }

  private async prepareProjectMutation(
    args: DesktopProjectAuthorizationArgs,
    input: ProjectMutationAuthorizationInput
  ): Promise<ProjectAuthorizationDecision> {
    const rootPath = args.workspaceRootService.resolveProjectAuthorizationRootPath(
      args.sessionId,
      this.resolveMutationAuthorizationPath(args, input)
    )
    const activeRoot = args.workspaceRootService.getActiveRootPath(args.sessionId)
    const executionRoot = this.resolveExecutionRootPath(args)
    const alreadyAuthorized =
      (activeRoot != null && isSameOrChildPath(activeRoot, rootPath)) ||
      (executionRoot != null && isSameOrChildPath(executionRoot, rootPath))

    if (alreadyAuthorized)
      return this.buildDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: true,
        authorizationScope: 'project',
        message: '目标项目已经由当前会话授权，项目能力可直接执行。',
      })

    return this.buildDecision({
      approved: false,
      rootPath,
      switched: false,
      alreadyAuthorized: false,
      authorizationScope: 'project',
      message: `目标项目未绑定到当前会话，Desktop 不允许 Agent 自行切换项目。${this.describeInactiveRootNextStep(args)}`,
    })
  }

  private describeInactiveRootNextStep(args: DesktopProjectAuthorizationArgs): string {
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
    projectAutoApprovalNotice?: LooseOptional<ProjectAutoApprovalNotice>
    autoApproved?: boolean
    authorizationScope?: ProjectMutationAuthorizationScope
  }): ProjectAuthorizationDecision {
    return {
      approved: input.approved,
      rootPath: input.rootPath,
      switched: input.switched,
      alreadyAuthorized: input.alreadyAuthorized,
      rejectionMessage: toNullable(input.rejectionMessage),
      deferred: !!input.deferred,
      message: input.message,
      ...(input.projectAutoApprovalNotice != null
        ? { projectAutoApprovalNotice: input.projectAutoApprovalNotice }
        : {}),
      autoApproved: !!input.autoApproved,
      authorizationScope: input.authorizationScope,
    }
  }

  private resolveExecutionRootPath(args: DesktopProjectAuthorizationArgs): Nullable<string> {
    try {
      return args.workspaceRootService.getExecutionRootPath(args.sessionId)
    } catch {
      return null
    }
  }

  private resolveMutationAuthorizationPath(
    args: DesktopProjectAuthorizationArgs,
    input: ProjectMutationAuthorizationInput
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

export { DesktopProjectAuthorization }
export type {
  DesktopProjectAuthorizationArgs,
  DesktopProjectAuthorizationRootPort,
  ProjectAuthorizationApi,
}
