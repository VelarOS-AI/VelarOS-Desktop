import { dirname, isAbsolute, resolve } from 'node:path'

import { AppError } from '@shared/error'
import type { WorkspaceAutoApprovalNotice } from '@shared/types'

import type { ToolExecutionApi, ToolWorkspaceApi } from '../../tools/ToolTypes'
import type { WorkspaceRootService } from '../../workspace/domain'

type WorkspaceMutationAuthorizationScope = 'operation' | 'workspace'

interface WorkspaceAuthorizationArgs {
  abortSignal: AbortSignal
  autoApproveHighImpactActions: boolean
  execution: Nullable<ToolExecutionApi>
  sessionId: string
  workspaceRootService: WorkspaceRootService
}

/** Handles workspace switch and mutation authorization for tool calls. */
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
    reason: string,
    options: Parameters<ToolWorkspaceApi['prepareWorkspaceSwitch']>[2] = {}
  ) {
    const rootPath = args.workspaceRootService.resolveWorkspaceRootPath(args.sessionId, path)
    const activeRoot = args.workspaceRootService.getActiveRootPath(args.sessionId)
    const wasActive = activeRoot === rootPath
    const isRegistered = args.workspaceRootService.isWorkspaceRootRegistered(
      args.sessionId,
      rootPath
    )
    const hasSwitchAuthorization = args.workspaceRootService.hasWorkspaceSwitchAuthorization(
      args.sessionId,
      rootPath
    )

    if (wasActive) {
      return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: true,
        message: '目标工作区已经是当前激活工作区。',
      })
    }

    if (isRegistered && hasSwitchAuthorization) {
      args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
      return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: true,
        alreadyAuthorized: true,
        authorizationScope: 'workspace',
        message: '该工作区已获授权，已切换为当前激活工作区。',
      })
    }

    let autoApproved = false
    if (!args.execution) {
      throw new AppError('PERMISSION', '切换或加入项目工作区需要用户确认。')
    }

    const action = options.action ?? (isRegistered ? 'switch' : 'add')
    const decision = await args.execution.awaitConfirmationDecision(
      this.formatWorkspaceSwitchMessage(rootPath, reason, action),
      args.abortSignal
    )
    autoApproved = Object.is(decision.autoApproved, true)

    if (!decision.approved) {
      return this.buildWorkspaceAuthorizationDecision({
        approved: false,
        rootPath,
        switched: false,
        alreadyAuthorized: false,
        rejectionMessage: decision.message,
        message: decision.message?.trim()
          ? `用户拒绝进入工作区，并说明：${decision.message.trim()}`
          : '用户拒绝进入工作区，且没有提供原因。',
      })
    }

    args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
    return this.buildWorkspaceAuthorizationDecision({
      approved: true,
      rootPath,
      switched: !wasActive,
      alreadyAuthorized: hasSwitchAuthorization,
      autoApproved,
      authorizationScope: 'workspace',
      workspaceAutoApprovalNotice: autoApproved
        ? this.buildWorkspaceAutoApprovalNotice({
            action,
            rootPath,
            reason,
            message: isRegistered
              ? '全局自动批准已允许切换到该工作区。'
              : '全局自动批准已允许加入并切换该工作区。',
          })
        : null,
      message: isRegistered
        ? '工作区切换已获批准，并已切换为当前激活工作区。'
        : '工作区已获批准、加入并切换为当前激活工作区。',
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
    const wasActive = args.workspaceRootService.getActiveRootPath(args.sessionId) === rootPath

    if (wasActive) {
      return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: true,
        authorizationScope: 'workspace',
        message: '目标工作区已经激活，工作区相关工具可直接执行。',
      })
    }

    if (!shouldActivateRoot) {
      return this.buildWorkspaceAuthorizationDecision({
        approved: false,
        rootPath,
        switched: false,
        alreadyAuthorized: false,
        rejectionMessage: null,
        message: '目标工作区尚未激活；当前策略要求先进入对应工作区后再执行工作区相关操作。',
      })
    }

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
      rejectionMessage: (isPresent(input.rejectionMessage) ? input.rejectionMessage : null),
      deferred: input.deferred ?? false,
      message: input.message,
      workspaceAutoApprovalNotice: (isPresent(input.workspaceAutoApprovalNotice) ? input.workspaceAutoApprovalNotice : null),
      autoApproved: input.autoApproved ?? false,
      authorizationScope: input.authorizationScope,
    }
  }

  private resolveMutationAuthorizationPath(
    args: WorkspaceAuthorizationArgs,
    input: Parameters<ToolWorkspaceApi['prepareMutationWorkspace']>[0]
  ): string | undefined {
    const cwd = input.cwd?.trim()
    const targetPath = input.targetPath?.trim()
    if (!targetPath) {
      return cwd
    }

    if (isAbsolute(targetPath)) {
      const resolvedTargetPath = resolve(targetPath)
      const userRoot = args.workspaceRootService.findUserRootForPath(
        args.sessionId,
        resolvedTargetPath
      )
      return userRoot ?? dirname(resolvedTargetPath)
    }

    if (!cwd) {
      return targetPath
    }

    return resolve(
      args.workspaceRootService.resolveWorkspaceRootPath(args.sessionId, cwd),
      targetPath
    )
  }

  private buildWorkspaceAutoApprovalNotice(input: {
    rootPath: string
    reason: string
    action: WorkspaceAutoApprovalNotice['action']
    message: string
  }): WorkspaceAutoApprovalNotice {
    const approvedAt = Date.now()
    return {
      id: `workspace-auto-approval:${input.action}:${input.rootPath}:${approvedAt}`,
      path: input.rootPath,
      reason: input.reason,
      action: input.action,
      message: input.message,
      approvedAt,
    }
  }

  private formatWorkspaceSwitchMessage(
    rootPath: string,
    reason: string,
    action: 'add' | 'switch'
  ): string {
    return [
      '工作区授权请求',
      action === 'switch' ? '类型：切换工作区' : '类型：加入并切换工作区',
      `目标工作区：${rootPath}`,
      `原因：${reason}`,
      action === 'switch'
        ? '同意后，该项目会立即切换为当前激活工作区。'
        : '同意后，该项目会加入当前会话工作区，并立即切换为当前激活工作区。',
      '进入项目工作区后，工作区检索、修改和执行类工具会自动可用，不再单独请求编辑授权。',
      '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
    ].join('\n')
  }
}

export { WorkspaceAuthorization }
export type { WorkspaceAuthorizationArgs }
