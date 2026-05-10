import { AppError } from '@shared/error'
import type { WorkspaceAutoApprovalNotice, WorkspaceSwitchSuggestion } from '@shared/types'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { ToolExecutionApi, ToolWorkspaceApi } from '../../tools/ToolTypes'

interface BuildWorkspaceToolContextArgs {
  abortSignal: AbortSignal
  autoApproveHighImpactActions: boolean
  execution: ToolExecutionApi | null
  sessionId: string
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
}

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
        // session 里只有 session root（无 user root）时，第一次碰到已注册 root 直接切换；
        // 已有其他 user root 说明用户已有工作现场，推建议卡由用户决定。
        const hasUserRoot = args.workspaceRootService.hasUserRoot(args.sessionId)
        if (!hasUserRoot) {
          args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
          return this.buildWorkspaceAuthorizationDecision({
            approved: true,
            rootPath,
            switched: true,
            alreadyAuthorized: true,
            message: '首次接触该工作区，已自动切换为当前激活工作区。',
          })
        }

        const suggestion = this.buildWorkspaceSwitchSuggestion({
          currentRoot: activeRoot,
          reason,
          rootPath,
        })
        return this.buildWorkspaceAuthorizationDecision({
          approved: true,
          rootPath,
          switched: false,
          alreadyAuthorized: true,
          deferred: true,
          workspaceSwitchSuggestion: suggestion,
          message: '已发送非阻塞工作区切换建议；用户可选择是否立即切换。',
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
        workspaceAutoApprovalNotice: autoApproved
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
      const shouldActivateRoot = activate ?? !usesExplicitCwd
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
      const hasSwitchAuthorization = args.workspaceRootService.hasWorkspaceSwitchAuthorization(
        args.sessionId,
        rootPath
      )
      const hasMutationAuthorization = args.workspaceRootService.hasWorkspaceMutationAuthorization(
        args.sessionId,
        rootPath
      )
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
          workspaceAutoApprovalNotice: autoApproved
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
          autoApproved && !alreadyAuthorized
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
      prepareWorkspaceSwitch,
      prepareMutationWorkspace,
      listFiles: (options) => args.workspaceDomainService.listFiles(options),
      findFiles: (options) => args.workspaceDomainService.findFiles(options),
      findSymbols: (options) => args.workspaceDomainService.findSymbols(options),
      listExports: (options) => args.workspaceDomainService.listExports(options),
      findReferences: (options) => args.workspaceDomainService.findReferences(options),
      findImports: (options) => args.workspaceDomainService.findImports(options),
      findImporters: (options) => args.workspaceDomainService.findImporters(options),
      analyzeImpact: (options) => args.workspaceDomainService.analyzeImpact(options),
      getProjectInfo: () => args.workspaceDomainService.getProjectInfo(),
      suggestVerification: (options) => args.workspaceDomainService.suggestVerification(options),
      runVerificationPlan: (options) => args.workspaceDomainService.runVerificationPlan(options),
      readFile: (path, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFile(path, startLine, endLine, maxChars, args.sessionId),
      readFiles: (paths, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFiles(paths, startLine, endLine, maxChars, args.sessionId),
      searchInFiles: (options) => args.workspaceDomainService.searchInFiles(options),
      getGitStatus: () => args.workspaceDomainService.getGitStatus(),
      listChangedFiles: () => args.workspaceDomainService.listChangedFiles(),
      getGitDiff: (options) => args.workspaceDomainService.getGitDiff(options),
      writeFile: (path, content, options) =>
        args.workspaceDomainService.writeFile(path, content, options, args.sessionId),
      deleteFile: (path) => args.workspaceDomainService.deleteFile(path, args.sessionId),
      moveFile: (fromPath, toPath, overwrite) =>
        args.workspaceDomainService.moveFile(fromPath, toPath, overwrite, args.sessionId),
      applyPatch: (patch, options) =>
        args.workspaceDomainService.applyPatch(patch, options, args.sessionId),
      replaceText: (options) => args.workspaceDomainService.replaceText(options, args.sessionId),
      replaceLines: (options) => args.workspaceDomainService.replaceLines(options, args.sessionId),
      applyEdits: (options) => args.workspaceDomainService.applyEdits(options, args.sessionId),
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
    workspaceSwitchSuggestion?: WorkspaceSwitchSuggestion | null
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
      workspaceSwitchSuggestion: input.workspaceSwitchSuggestion ?? null,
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

  private buildWorkspaceSwitchSuggestion(input: {
    rootPath: string
    reason: string
    currentRoot: string | null
  }): WorkspaceSwitchSuggestion {
    return {
      id: `workspace-switch:${input.rootPath}`,
      path: input.rootPath,
      reason: input.reason,
      currentRoot: input.currentRoot,
      requestedAt: Date.now(),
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
