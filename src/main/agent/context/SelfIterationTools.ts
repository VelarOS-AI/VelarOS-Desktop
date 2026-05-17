import { AppError } from '@shared/error'
import type { SelfIterationTargetRequest } from '@shared/types'

import type { SelfIterationDomainService } from '../../selfIteration/Domain'
import type { ToolContext } from '../../tools/ToolTypes'

interface BuildSelfIterationToolContextArgs {
  sessionId: string
  selfIterationDomainService?: SelfIterationDomainService
}

/** Adapts the self-iteration domain into the selfIteration API exposed to tools. */
class SelfIterationToolContext {
  public buildSelfIteration(args: BuildSelfIterationToolContextArgs): ToolContext['selfIteration'] {
    const requireDomain = (): SelfIterationDomainService => {
      if (!args.selfIterationDomainService) {
        throw new AppError('VALIDATION', '当前运行时没有可用的分身调度能力。')
      }

      return args.selfIterationDomainService
    }
    const workspacePayload = (): Pick<
      SelfIterationTargetRequest,
      'workspaceRoot' | 'chatSessionId'
    > => ({
      workspaceRoot: process.cwd(),
      chatSessionId: args.sessionId,
    })

    return {
      getTargetState: () => requireDomain().getTargetState(workspacePayload()),
      diagnoseTarget: () => requireDomain().diagnoseTarget(workspacePayload()),
      startTarget: (request = {}) =>
        requireDomain().startTarget({
          ...workspacePayload(),
          ...request,
          chatSessionId: args.sessionId,
          useWorktree: request.useWorktree ?? true,
        }),
      stopTarget: (request = {}) =>
        requireDomain().stopTarget({
          ...workspacePayload(),
          ...request,
          chatSessionId: args.sessionId,
        }),
      inspectTarget: (request = {}) =>
        requireDomain().inspectTarget({
          ...workspacePayload(),
          ...request,
          chatSessionId: args.sessionId,
        }),
      chatWithTarget: (request) =>
        requireDomain().chatWithTarget({
          ...workspacePayload(),
          ...request,
          chatSessionId: args.sessionId,
        }),
      promoteTarget: (request = {}) =>
        requireDomain().promoteTarget({
          ...workspacePayload(),
          ...request,
          chatSessionId: args.sessionId,
        }),
    }
  }
}

export { SelfIterationToolContext }
export type { BuildSelfIterationToolContextArgs }
