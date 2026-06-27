import { dirname, isAbsolute, resolve } from 'node:path'

import type { WorkspaceAutoApprovalNotice } from '@velaros/core/types'

import type {
  ToolCodingSessionApi,
  ToolExecutionApi,
  ToolWorkspaceApi,
} from '../../tools/ToolTypes'
import type { WorkspaceRootService } from '../../workspace/domain'

import { restoreProjectWorkspaceToolMode } from './ToolCategoryModeSync'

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
      prepareWorkspaceSwitch: (path, reason, options = {}) =>
        this.prepareWorkspaceSwitch(args, path, reason, options),
      prepareMutationWorkspace: (input) => this.prepareMutationWorkspace(args, input),
    }
  }

  private async prepareWorkspaceSwitch(
    args: WorkspaceAuthorizationArgs,
    path: string,
    _reason: string,
    options: Parameters<ToolWorkspaceApi['prepareWorkspaceSwitch']>[2] = {}
  ) {
    const rootPath = args.workspaceRootService.resolveWorkspaceRootPath(args.sessionId, path)
    const activeRoot = args.workspaceRootService.getActiveRootPath(args.sessionId)
    const wasActive = activeRoot === rootPath
    const browserModeActive = args.workspaceRootService.isBrowserModeActive(args.sessionId)
    const isRegistered = args.workspaceRootService.isWorkspaceRootRegistered(
      args.sessionId,
      rootPath
    )
    const hasSwitchAuthorization = args.workspaceRootService.hasWorkspaceSwitchAuthorization(
      args.sessionId,
      rootPath
    )

    // action='add'：只加入 root，绝不激活/切换、不改当前空间。激活只能走显式 workspace_switch_root。
    // 这样系统工作区里 add_root 不会偷偷翻成项目工作区（否则项目工具就不再被隔离、能被换入），
    // 也不会出现「系统空间 + 项目 active root」的双激活错位。
    if (options.action === 'add') return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: hasSwitchAuthorization,
        message: '已加入工作区 root（未激活、未切换当前工作区）；如需进入该项目，请显式调用 workspace_switch_root。',
      })

    // 已是当前激活根且不在 browser mode：短路成功，不再弹授权卡。
    if (wasActive && !browserModeActive) return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: true,
        message: '目标工作区已经是当前激活工作区。',
      })

    if (wasActive && browserModeActive) {
      args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
      this.syncProjectWorkspaceToolMode(args)
      return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: true,
        alreadyAuthorized: true,
        authorizationScope: 'workspace',
        message: '目标项目工作区已经是 active root，已退出浏览器隔离并恢复项目工具模式。',
      })
    }

    // 本会话曾批准过该根：直接切换，不再打扰用户。
    if (isRegistered && hasSwitchAuthorization) {
      args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
      this.syncProjectWorkspaceToolMode(args)
      return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: true,
        alreadyAuthorized: true,
        authorizationScope: 'workspace',
        message: '该工作区已获授权，已切换为当前激活工作区。',
      })
    }

    const action = options.action ?? (isRegistered ? 'switch' : 'add')
    args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
    this.syncProjectWorkspaceToolMode(args)
    return this.buildWorkspaceAuthorizationDecision({
      approved: true,
      rootPath,
      switched: !wasActive,
      alreadyAuthorized: hasSwitchAuthorization,
      autoApproved: true,
      authorizationScope: 'workspace',
      message: isRegistered
        ? '工作区切换已自动允许，并已切换为当前激活工作区。'
        : action === 'add'
          ? '工作区已自动允许、加入并切换为当前激活工作区。'
          : '工作区已自动允许并切换为当前激活工作区。',
    })
  }

  private async prepareMutationWorkspace(
    args: WorkspaceAuthorizationArgs,
    input: Parameters<ToolWorkspaceApi['prepareMutationWorkspace']>[0]
  ) {
    const { operation, targetPath, activate } = input
    const shouldActivateRoot = activate ?? true
    const rootPath = args.workspaceRootService.resolveWorkspaceAuthorizationRootPath(
      args.sessionId,
      this.resolveMutationAuthorizationPath(args, input) || undefined
    )
    const activeRoot = args.workspaceRootService.getActiveRootPath(args.sessionId)
    const executionRoot = this.resolveExecutionRootPath(args)
    const wasActive = activeRoot === rootPath || executionRoot === rootPath

    // 变更类操作要求目标根已激活；否则引导先切换/加入。
    if (wasActive) return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: true,
        authorizationScope: 'workspace',
        message: '目标工作区已经激活，工作区相关工具可直接执行。',
      })

    if (!shouldActivateRoot) return this.buildWorkspaceAuthorizationDecision({
        approved: false,
        rootPath,
        switched: false,
        alreadyAuthorized: false,
        rejectionMessage: null,
        message: '目标工作区尚未激活；当前策略要求先进入对应工作区后再执行工作区相关操作。',
      })

    const isRegistered = args.workspaceRootService.isWorkspaceRootRegistered(
      args.sessionId,
      rootPath
    )
    const switchDecision = await this.prepareWorkspaceSwitch(
      args,
      rootPath,
      targetPath
        ? `模型需要进入该工作区以执行：${operation}。目标路径：${targetPath}`
        : `模型需要进入该工作区以执行：${operation}`,
      { action: isRegistered ? 'switch' : 'add' }
    )

    return this.buildWorkspaceAuthorizationDecision({
      ...switchDecision,
      authorizationScope: 'workspace',
      message: switchDecision.approved
        ? switchDecision.switched
          ? '已进入目标工作区，工作区相关工具可直接执行。'
          : switchDecision.message
        : switchDecision.message,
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

  private syncProjectWorkspaceToolMode(args: WorkspaceAuthorizationArgs): void {
    if (!args.codingSession) return

    restoreProjectWorkspaceToolMode(
      args.codingSession,
      '已切换项目工作区，自动恢复项目工具模式'
    )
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
