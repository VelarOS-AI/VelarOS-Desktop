import { dirname, isAbsolute, resolve } from 'node:path'

import { isPresent, Log,toNullable, toOptional } from '@velaros/core'
import { getSpaceDescriptor } from '@velaros/core/spaces/spaceDescriptors'
import type { ToolExecutionApi, WorkspaceAutoApprovalNotice } from '@velaros/core/types'
import { isPathInsideRoot } from '@velaros/core/utils/PathContainmentHelper'

import type { ToolCodingSessionApi, ToolWorkspaceApi } from '../../tool-library'

import type { WorkspaceAuthorizationRootService } from './host-ports'

type WorkspaceMutationAuthorizationScope = 'operation' | 'workspace'

interface WorkspaceAuthorizationArgs {
  abortSignal: AbortSignal
  execution: Nullable<ToolExecutionApi>
  sessionId: string
  codingSession?: ToolCodingSessionApi
  workspaceRootService: WorkspaceAuthorizationRootService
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
   * 登记项目 root（追加语义）。系统不再支持 agent 切换工作区：这里只把 root 登记进会话备选，
   * 永远不激活/切换。Project 身份可派 dispatch_agent；System/Browser 需要用户或 Workbench 切回 Project。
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
      message: `已登记工作区 root（未激活、未切换）；${this.describeInactiveRootNextStep(args)}`,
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
    // 全等之外还要认「根内包含」：目标在执行根/激活根的子目录时同属该根。
    // 曾只做全等比较——project 空间靠 findProjectRootForPath 兜住子目录,而 system 空间的
    // scratch 执行根不在注册表里,任何子目录写入(如 office 产物 office-test/x.docx)都被误拒,
    // 且拒绝文案误导为「跨项目执行」(2026-07 office 工具族验收真机实锤)。
    const wasActive =
      activeRoot === rootPath ||
      executionRoot === rootPath ||
      (isPresent(activeRoot) && isPathInsideRoot(activeRoot, rootPath)) ||
      (isPresent(executionRoot) && isPathInsideRoot(executionRoot, rootPath))

    // 变更类操作要求目标根已激活。目标未激活时直接拒绝：Project 可派子 Agent，
    // System/Browser 则引导用户或 Workbench 切回 Project。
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
      message: `目标工作区尚未激活，且系统不支持 agent 切换工作区。${this.describeInactiveRootNextStep(args)}`,
    })
  }

  private describeInactiveRootNextStep(args: WorkspaceAuthorizationArgs): string {
    // 空间可组装（宪章 §2）：绑定根的空间才允许派发子 Agent，读 descriptor.binding；
    // 会话缺席时按非项目身份提示（逐字节等价于原 `?.` 判等回落 false）。
    const activeSpace = args.codingSession?.getActiveWorkspaceSpace()
    return activeSpace != null && getSpaceDescriptor(activeSpace).binding === 'root'
      ? '要在该项目里执行，请从当前 Project 身份派 dispatch_agent 子 Agent，或由用户手动切换。'
      : '当前 System/Browser 身份不允许派发子 Agent；请用户或 Workbench 切换到 Project 后再跨项目执行。'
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
    const service = args.workspaceRootService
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
