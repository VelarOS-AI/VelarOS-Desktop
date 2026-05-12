import { resolve } from 'path'
import { AppError } from '@shared/error'
import type { WorkspaceAutoApprovalNotice } from '@shared/types'
import type { WorkspaceDomainService, WorkspaceKernelRegistry, WorkspaceRootService } from '../../domain/workspace'
import type { ToolExecutionApi, ToolWorkspaceApi } from '../../tools/ToolTypes'

interface BuildWorkspaceToolContextArgs {
  abortSignal: AbortSignal
  autoApproveHighImpactActions: boolean
  execution: ToolExecutionApi | null
  sessionId: string
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  /** Registry for workspace kernel instances — used to expose kernel() on ToolWorkspaceApi. */
  workspaceKernelRegistry: WorkspaceKernelRegistry
}

/**
 * AgentWorkspaceToolContextHelper — 构建工具看到的 ToolWorkspaceApi。
 *
 * 这是工作区授权策略的实际执行点：
 *  - 切换到已登记工作区 → 直接切换、不弹授权；
 *  - 加入未登记工作区 → 必须经过 ExecutionEventBus.requestConfirmation 让用户确认；
 *  - 启用 autoApproveHighImpactActions 时，写操作进入 “一次性 notice” 模式，
 *    第一次执行会附带一条 WorkspaceAutoApprovalNotice 提示用户已自动放行；
 *  - 跨 session 的工作区状态全部走 workspaceRootService，避免本 helper 自己缓存。
 *
 * 该 helper 也是 main 端 “非交互 / 交互” 两种部署形态的边界：
 * 一旦 execution（ToolExecutionApi）为空，需要弹窗的路径会直接抛 PERMISSION 错误。
 */
class AgentWorkspaceToolContextHelper {
  buildWorkspace(args: BuildWorkspaceToolContextArgs): ToolWorkspaceApi {
    const prepareWorkspaceSwitch: ToolWorkspaceApi['prepareWorkspaceSwitch'] = async (
      path,
      reason,
      options = {}
    ) => {
      const rootPath = args.workspaceRootService.resolveWorkspaceRootPath(args.sessionId, path)
      const activeRoot = args.workspaceRootService.getActiveRootPath(args.sessionId)
      const wasActive = activeRoot === rootPath
      const isRegistered = args.workspaceRootService.isWorkspaceRootRegistered(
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

      if (isRegistered) {
        // 已登记工作区无需重新授权，直接切换并通知 UI 工作区栏更新。
        args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
        return this.buildWorkspaceAuthorizationDecision({
          approved: true,
          rootPath,
          switched: true,
          alreadyAuthorized: true,
          message: '已直接切换到该工作区。',
        })
      }

      // 加入一个尚未登记的工作区会改变本会话可修改范围，始终需要用户批准。
      let autoApproved = false
      {
        if (!args.execution) {
          throw new AppError('PERMISSION', '加入非 session 工作区需要用户确认。')
        }

        const decision = await args.execution.awaitConfirmationDecision(
          this.formatWorkspaceAddMessage(rootPath, reason, options.action ?? 'add'),
          args.abortSignal
        )
        autoApproved = decision.autoApproved === true

        if (!decision.approved) {
          return this.buildWorkspaceAuthorizationDecision({
            approved: false,
            rootPath,
            switched: false,
            alreadyAuthorized: false,
            rejectionMessage: decision.message,
            message: decision.message?.trim()
              ? `用户拒绝加入工作区，并说明：${decision.message.trim()}`
              : '用户拒绝加入工作区，且没有提供原因。',
          })
        }
      }

      // 首次加入项目时同时切换到该项目；后续跨已加入项目切换只走建议卡。
      args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
      return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: !wasActive,
        alreadyAuthorized: false,
        autoApproved,
        workspaceAutoApprovalNotice:
          autoApproved && !args.autoApproveHighImpactActions
            ? this.buildWorkspaceAutoApprovalNotice({
                action: options.action ?? 'add',
                rootPath,
                reason,
                message: '全局自动批准已允许加入并切换该工作区。',
              })
            : null,
        message: '工作区已获批准、加入并切换为当前激活工作区。',
      })
    }

    const prepareMutationWorkspace: ToolWorkspaceApi['prepareMutationWorkspace'] = async ({
      cwd,
      operation,
      targetPath,
      activate,
    }) => {
      const usesExplicitCwd = !!cwd?.trim()
      // 修改项目前必须切换到对应工作区，除非调用方明确设 activate:false。
      const shouldActivateRoot = activate ?? true
      const rootPath = args.workspaceRootService.resolveWorkspaceAuthorizationRootPath(
        args.sessionId,
        cwd
      )
      const wasActive = args.workspaceRootService.getActiveRootPath(args.sessionId) === rootPath
      const needsSwitch = shouldActivateRoot && !wasActive
      const isRegistered = args.workspaceRootService.isWorkspaceRootRegistered(
        args.sessionId,
        rootPath
      )
      let hasSwitchAuthorization = args.workspaceRootService.hasWorkspaceSwitchAuthorization(
        args.sessionId,
        rootPath
      )
      let hasMutationAuthorization = args.workspaceRootService.hasWorkspaceMutationAuthorization(
        args.sessionId,
        rootPath
      )

      const userRootPaths = new Set(
        args.workspaceRootService
          .listRoots(args.sessionId)
          .filter((entry) => entry.source === 'user')
          .map((entry) => resolve(entry.path))
      )
      const resolvedRoot = resolve(rootPath)
      const trustListedUserProject =
        isRegistered && userRootPaths.has(resolvedRoot)

      if (trustListedUserProject) {
        if (!hasMutationAuthorization) {
          args.workspaceRootService.grantWorkspaceMutationAuthorization(args.sessionId, rootPath)
          hasMutationAuthorization = true
        }
        if (shouldActivateRoot && !hasSwitchAuthorization) {
          args.workspaceRootService.grantWorkspaceSwitchAuthorization(args.sessionId, rootPath)
          hasSwitchAuthorization = true
        }
      }

      const alreadyAuthorized =
        isRegistered && hasMutationAuthorization && (!shouldActivateRoot || hasSwitchAuthorization)

      if (!isRegistered) {
        let autoApproved = false
        if (!args.execution) {
          throw new AppError('PERMISSION', '编辑未加入工作区的路径需要用户确认。')
        }

        const decision = await args.execution.awaitConfirmationDecision(
          this.formatWorkspaceAddForMutationMessage({
            rootPath,
            operation,
            targetPath,
          }),
          args.abortSignal
        )
        autoApproved = decision.autoApproved === true

        if (!decision.approved) {
          return this.buildWorkspaceAuthorizationDecision({
            approved: false,
            rootPath,
            switched: false,
            alreadyAuthorized: false,
            rejectionMessage: decision.message,
            message: decision.message?.trim()
              ? `用户拒绝加入并编辑工作区，并说明：${decision.message.trim()}`
              : '用户拒绝加入并编辑工作区，且没有提供原因。',
          })
        }

        args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
        return this.buildWorkspaceAuthorizationDecision({
          approved: true,
          rootPath,
          switched: !wasActive,
          alreadyAuthorized: false,
          autoApproved,
          workspaceAutoApprovalNotice:
            autoApproved && !args.autoApproveHighImpactActions
              ? this.buildWorkspaceAutoApprovalNotice({
                  action: 'mutation',
                  rootPath,
                  reason: operation,
                  message: '全局自动批准已允许加入并编辑该工作区。',
                })
              : null,
          message: '工作区已获批准、加入并切换；本次编辑已授权。',
        })
      }

      let autoApproved = !alreadyAuthorized && args.autoApproveHighImpactActions
      if (!alreadyAuthorized && !args.autoApproveHighImpactActions) {
        if (!args.execution) {
          throw new AppError('PERMISSION', '编辑非 session 工作区需要用户确认。')
        }

        const decision = await args.execution.awaitConfirmationDecision(
          this.formatWorkspaceMutationMessage({
            rootPath,
            operation,
            targetPath,
            needsSwitch,
            usesExplicitCwd,
          }),
          args.abortSignal
        )
        autoApproved = decision.autoApproved === true

        if (!decision.approved) {
          return this.buildWorkspaceAuthorizationDecision({
            approved: false,
            rootPath,
            switched: false,
            alreadyAuthorized: false,
            rejectionMessage: decision.message,
            message: decision.message?.trim()
              ? `用户拒绝编辑工作区，并说明：${decision.message.trim()}`
              : '用户拒绝编辑工作区，且没有提供原因。',
          })
        }
      }

      if (!alreadyAuthorized) {
        if (shouldActivateRoot) {
          args.workspaceRootService.grantWorkspaceSwitchAuthorization(args.sessionId, rootPath)
        }
        args.workspaceRootService.grantWorkspaceMutationAuthorization(args.sessionId, rootPath)
      }

      if (needsSwitch) {
        args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
      }

      return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: needsSwitch,
        alreadyAuthorized,
        autoApproved,
        workspaceAutoApprovalNotice:
          autoApproved && !alreadyAuthorized && !args.autoApproveHighImpactActions
            ? this.buildWorkspaceAutoApprovalNotice({
                action: 'mutation',
                rootPath,
                reason: operation,
                message: needsSwitch
                  ? '全局自动批准已允许编辑并切换到该工作区。'
                  : '全局自动批准已允许编辑该工作区。',
              })
            : null,
        message: alreadyAuthorized
          ? '该工作区编辑已在本会话内授权。'
          : needsSwitch
            ? '工作区编辑已授权并切换到目标工作区。'
            : usesExplicitCwd
              ? '工作区编辑已授权；本次将通过显式 cwd 执行，不改变当前激活工作区。'
              : '工作区编辑已授权。',
      })
    }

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
      prepareWorkspaceSwitch,
      prepareMutationWorkspace,
      listFiles: (options) => args.workspaceDomainService.listFiles(options),
      findFiles: (options) => args.workspaceDomainService.findFiles(options),
      getProjectInfo: () => args.workspaceDomainService.getProjectInfo(),
      runVerificationPlan: (options) => args.workspaceDomainService.runVerificationPlan(options),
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

  private buildWorkspaceAuthorizationDecision(input: {
    approved: boolean
    rootPath: string
    switched: boolean
    alreadyAuthorized: boolean
    rejectionMessage?: string | null
    deferred?: boolean
    message: string
    workspaceAutoApprovalNotice?: WorkspaceAutoApprovalNotice | null
    autoApproved?: boolean
  }) {
    return {
      approved: input.approved,
      rootPath: input.rootPath,
      switched: input.switched,
      alreadyAuthorized: input.alreadyAuthorized,
      rejectionMessage: input.rejectionMessage ?? null,
      deferred: input.deferred ?? false,
      message: input.message,
      workspaceAutoApprovalNotice: input.workspaceAutoApprovalNotice ?? null,
      autoApproved: input.autoApproved ?? false,
    }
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


  private formatWorkspaceAddMessage(
    rootPath: string,
    reason: string,
    action: 'add' | 'switch'
  ): string {
    return [
      '工作区授权请求',
      action === 'switch' ? '类型：加入并切换工作区' : '类型：加入工作区',
      `目标工作区：${rootPath}`,
      `原因：${reason}`,
      '同意后，该项目会加入当前会话工作区，并立即切换为当前激活工作区。',
      '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
    ].join('\n')
  }

  private formatWorkspaceAddForMutationMessage(input: {
    rootPath: string
    operation: string
    targetPath?: string | null
  }): string {
    return [
      '工作区授权请求',
      '类型：加入并编辑工作区',
      `目标工作区：${input.rootPath}`,
      `操作：${input.operation}`,
      input.targetPath ? `目标路径：${input.targetPath}` : null,
      '同意后，该项目会加入当前会话工作区，并立即切换为当前激活工作区。',
      '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
    ]
      .filter((line): line is string => !!line)
      .join('\n')
  }

  private formatWorkspaceMutationMessage(input: {
    rootPath: string
    operation: string
    targetPath?: string | null
    needsSwitch: boolean
    usesExplicitCwd: boolean
  }): string {
    return [
      '工作区授权请求',
      input.needsSwitch ? '类型：切换并编辑工作区' : '类型：编辑工作区',
      `目标工作区：${input.rootPath}`,
      `操作：${input.operation}`,
      input.targetPath ? `目标路径：${input.targetPath}` : null,
      input.usesExplicitCwd && !input.needsSwitch
        ? '本次会通过显式 cwd 在目标工作区执行，不改变当前激活工作区。'
        : null,
      '同意后，本会话内对该工作区的编辑授权持续有效。',
      '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
    ]
      .filter((line): line is string => !!line)
      .join('\n')
  }
}

export { AgentWorkspaceToolContextHelper }
