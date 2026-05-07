import { AppError } from '@shared/error'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type {
  ToolExecutionApi,
  ToolWorkspaceApi,
} from '../../tools/ToolTypes'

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
      reason
    ) => {
      const rootPath = args.workspaceRootService.resolveWorkspaceRootPath(args.sessionId, path)
      const wasActive = args.workspaceRootService.getActiveRootPath(args.sessionId) === rootPath
      const alreadyAuthorized = args.workspaceRootService.hasWorkspaceSwitchAuthorization(
        args.sessionId,
        rootPath
      )

      if (!alreadyAuthorized && !args.autoApproveHighImpactActions) {
        if (!args.execution) {
          throw new AppError('PERMISSION', '切换非 session 工作区需要用户确认。')
        }

        const decision = await args.execution.awaitConfirmationDecision(
          this.formatWorkspaceSwitchMessage(rootPath, reason),
          args.abortSignal
        )

        if (!decision.approved) {
          return this.buildWorkspaceAuthorizationDecision({
            approved: false,
            rootPath,
            switched: false,
            alreadyAuthorized: false,
            rejectionMessage: decision.message,
            message: decision.message?.trim()
              ? `用户拒绝切换工作区，并说明：${decision.message.trim()}`
              : '用户拒绝切换工作区，且没有提供原因。',
          })
        }
      }

      if (!alreadyAuthorized) {
        args.workspaceRootService.grantWorkspaceSwitchAuthorization(args.sessionId, rootPath)
      }

      args.workspaceRootService.setActiveRoot(args.sessionId, rootPath)
      return this.buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: !wasActive,
        alreadyAuthorized,
        message: alreadyAuthorized ? '该工作区切换已在本会话内授权。' : '工作区切换已授权并生效。',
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
      const hasSwitchAuthorization = args.workspaceRootService.hasWorkspaceSwitchAuthorization(
        args.sessionId,
        rootPath
      )
      const hasMutationAuthorization = args.workspaceRootService.hasWorkspaceMutationAuthorization(
        args.sessionId,
        rootPath
      )
      const alreadyAuthorized =
        hasMutationAuthorization && (!shouldActivateRoot || hasSwitchAuthorization)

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
        args.workspaceDomainService.readFile(path, startLine, endLine, maxChars),
      readFiles: (paths, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFiles(paths, startLine, endLine, maxChars),
      searchInFiles: (options) => args.workspaceDomainService.searchInFiles(options),
      getGitStatus: () => args.workspaceDomainService.getGitStatus(),
      listChangedFiles: () => args.workspaceDomainService.listChangedFiles(),
      getGitDiff: (options) => args.workspaceDomainService.getGitDiff(options),
      writeFile: (path, content, options) =>
        args.workspaceDomainService.writeFile(path, content, options),
      deleteFile: (path) => args.workspaceDomainService.deleteFile(path),
      moveFile: (fromPath, toPath, overwrite) =>
        args.workspaceDomainService.moveFile(fromPath, toPath, overwrite),
      applyPatch: (patch, options) => args.workspaceDomainService.applyPatch(patch, options),
      replaceText: (options) => args.workspaceDomainService.replaceText(options),
      replaceLines: (options) => args.workspaceDomainService.replaceLines(options),
      applyEdits: (options) => args.workspaceDomainService.applyEdits(options),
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
    message: string
  }) {
    return {
      approved: input.approved,
      rootPath: input.rootPath,
      switched: input.switched,
      alreadyAuthorized: input.alreadyAuthorized,
      rejectionMessage: input.rejectionMessage ?? null,
      message: input.message,
    }
  }

  private formatWorkspaceSwitchMessage(rootPath: string, reason: string): string {
    return [
      '工作区授权请求',
      '类型：切换工作区',
      `目标工作区：${rootPath}`,
      `原因：${reason}`,
      '同意后，本会话内再次切换到该工作区不再重复询问。',
      '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
    ].join('\n')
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
