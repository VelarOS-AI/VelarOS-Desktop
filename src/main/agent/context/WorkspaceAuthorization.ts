import { dirname, isAbsolute, resolve } from 'node:path'

import type { WorkspaceAutoApprovalNotice } from '@velaros/core/types'

import type {
  ToolCodingSessionApi,
  ToolExecutionApi,
  ToolWorkspaceApi,
} from '../../tools/ToolTypes'
import type { WorkspaceRootService } from '../../workspace/domain'

type WorkspaceMutationAuthorizationScope = 'operation' | 'workspace'

interface WorkspaceAuthorizationArgs {
  abortSignal: AbortSignal
  execution: Nullable<ToolExecutionApi>
  sessionId: string
  codingSession?: ToolCodingSessionApi
  workspaceRootService: WorkspaceRootService
}

/** 处理工具调用的工作区切换和变更授权。 */
class WorkspaceAuthorization {
  public build(
    args: WorkspaceAuthorizationArgs
  ): Pick<ToolWorkspaceApi, 'prepareWorkspaceSwitch' | 'prepareMutationWorkspace'> {
    return {
      prepareWorkspaceSwitch: (path, reason) =>
        this.prepareWorkspaceSwitch(args, path, reason),
      prepareMutationWorkspace: (input) => this.prepareMutationWorkspace(args, input),
    }
  }

  /**
   * 登记项目 root（add 语义）。系统不再支持 agent 切换工作区：这里只把 root 登记进会话备选，
   * 永远不激活/切换。要在该项目里执行，请派 dispatch_agent 子 agent，或由用户手动切换。
   */
  private async prepareWorkspaceSwitch(
    args: WorkspaceAuthorizationArgs,
    path: string,
    _reason: string
  ) {
    const rootPath = args.workspaceRootService.resolveWorkspaceRootPath(args.sessionId, path)
    return this.buildWorkspaceAuthorizationDecision({
      approved: true,
      rootPath,
      switched: false,
      alreadyAuthorized: false,
      message: '已登记工作区 root（未激活、未切换）；要在该项目里执行请派子 agent，或由用户手动切换。',
    })
  }

  private async prepareMutationWorkspace(
    args: WorkspaceAuthorizationArgs,
    input: Parameters<ToolWorkspaceApi['prepareMutationWorkspace']>[0]
  ) {
    const rootPath = args.workspaceRootService.resolveWorkspaceAuthorizationRootPath(
      args.sessionId,
      this.resolveMutationAuthorizationPath(args, input) || undefined
    )
    const activeRoot = args.workspaceRootService.getActiveRootPath(args.sessionId)
    const executionRoot = this.resolveExecutionRootPath(args)
    const wasActive = activeRoot === rootPath || executionRoot === rootPath

    // 变更类操作要求目标根已激活。系统不再支持 agent 切换工作区：目标未激活时直接拒绝，
    // 引导改用 dispatch_agent 子 agent，或由用户手动切换工作区。
    if (wasActive) return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: true,
        authorizationScope: 'workspace',
        message: '目标工作区已经激活，工作区相关工具可直接执行。',
      })

    return this.buildWorkspaceAuthorizationDecision({
      approved: false,
      rootPath,
      switched: false,
      alreadyAuthorized: false,
      rejectionMessage: null,
      authorizationScope: 'workspace',
      message:
        '目标工作区尚未激活，且系统不支持 agent 切换工作区。要在该项目里执行，请用 workspace_add_root 登记后派 dispatch_agent 子 agent，或请用户在工作区切换器里手动切换。',
    })
  }

  private buildWorkspaceAuthorizationDecision(input: {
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
  }) {
    return {
      approved: input.approved,
      rootPath: input.rootPath,
      switched: input.switched,
      alreadyAuthorized: input.alreadyAuthorized,
      rejectionMessage: toNullable(input.rejectionMessage),
      deferred: !!input.deferred,
      message: input.message,
      workspaceAutoApprovalNotice: toOptional(input.workspaceAutoApprovalNotice),
      autoApproved: !!input.autoApproved,
      authorizationScope: input.authorizationScope,
    }
  }

  private resolveExecutionRootPath(args: WorkspaceAuthorizationArgs): Nullable<string> {
    const service = args.workspaceRootService as WorkspaceRootService & {
      getExecutionRootPath?: (sessionId?: string) => string
    }
    if (!service.getExecutionRootPath) return null

    try {
      return service.getExecutionRootPath(args.sessionId)
    } catch (error) {
      Log.tag('WorkspaceAuthorization').warn('failed to resolve execution root path', {
        sessionId: args.sessionId,
        error,
      })
      return null
    }
  }

  private resolveMutationAuthorizationPath(
    args: WorkspaceAuthorizationArgs,
    input: Parameters<ToolWorkspaceApi['prepareMutationWorkspace']>[0]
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

export { WorkspaceAuthorization }
export type { WorkspaceAuthorizationArgs }
