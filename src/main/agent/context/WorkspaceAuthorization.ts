import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute, resolve } from 'node:path'

import type { WorkspaceAutoApprovalNotice, WorkspaceSwitchSuggestion } from '@velaros/core/types'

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
    const browserModeActive = args.workspaceRootService.isBrowserModeActive(args.sessionId)

    // action='add'：只登记 root 备选，绝不激活/切换。
    if (options.action === 'add') return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: false,
        message: '已登记工作区 root（未激活、未切换）；要进入该项目，请用户在工作区切换器里确认切换。',
      })

    // 已经是当前激活的项目工作区（且未处于浏览器隔离）：no-op 成功。
    if (wasActive && !browserModeActive) return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: false,
        alreadyAuthorized: true,
        message: '目标工作区已经是当前激活工作区。',
      })

    // 阻断式委托：agent 不直接改后端激活根；origin run 停下来等用户决策。
    // 批准 → 任务已委托给目标工作区，origin 本次收口；前台把当前工作区切到目标工作区
    // （没有则新建、起全新 agent 循环、只带委托任务）。拒绝 → 留在当前工作区继续。
    // 无 execution 通道（测试/CLI）时回退到非阻断建议卡。
    const suggestion = this.buildWorkspaceSwitchSuggestion(rootPath, activeRoot, reason, options.task)
    // 仅显式 workspace_switch_root（interactive）走阻断式确认；mutation 触发的切换仍走非阻断建议卡。
    if (options.interactive && args.execution) {
      const promptLines = [
        '切换到项目工作区并把任务委托过去？',
        `目标：${rootPath}`,
        ...(options.task ? [`任务：${options.task}`] : []),
        '批准后将切到该工作区并在那边继续；拒绝则留在当前工作区。',
      ]
      const decision = await args.execution.awaitConfirmationDecision(
        promptLines.join('\n'),
        args.abortSignal,
        { requireManualApproval: true }
      )
      if (decision.approved) {
        return this.buildWorkspaceAuthorizationDecision({
          approved: true,
          rootPath,
          switched: false,
          alreadyAuthorized: false,
          message: '已批准切换：任务已委托给目标工作区，本次到此结束。',
          // approved 标记：前台收到即直接执行切换+接力，无需再渲染建议卡。
          workspaceSwitchSuggestion: { ...suggestion, approved: true },
        })
      }
      return this.buildWorkspaceAuthorizationDecision({
        approved: false,
        rootPath,
        switched: false,
        alreadyAuthorized: false,
        rejectionMessage: decision.message,
        message: '用户拒绝切换：留在当前工作区继续。',
      })
    }

    return this.buildWorkspaceAuthorizationDecision({
      approved: false,
      rootPath,
      switched: false,
      alreadyAuthorized: false,
      message: '需要切换到目标工作区。已请求用户确认；确认后会把前台切到该工作区并在那边继续。',
      workspaceSwitchSuggestion: suggestion,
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
    workspaceSwitchSuggestion?: LooseOptional<WorkspaceSwitchSuggestion>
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
      workspaceSwitchSuggestion: toOptional(input.workspaceSwitchSuggestion),
      autoApproved: !!input.autoApproved,
      authorizationScope: input.authorizationScope,
    }
  }

  /** 构造一张「申请切换工作区」建议卡：agent 不直接切，由用户确认后前台切到目标工作区。 */
  private buildWorkspaceSwitchSuggestion(
    rootPath: string,
    currentRoot: Nullable<string>,
    reason: string,
    task?: LooseOptional<string>
  ): WorkspaceSwitchSuggestion {
    return {
      id: randomUUID(),
      path: rootPath,
      reason,
      task: toNullable(task?.trim() || null),
      currentRoot: toNullable(currentRoot),
      requestedAt: Date.now(),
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
