import { AppError } from '@shared/error'
import type {
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  ToolConfirmationDecisionOptions,
  ToolExecutionApi,
} from '@shared/types'

import { shouldAllowHighRiskToolProbe } from './ToolProbeRiskPolicy'

function buildProbeExecutionApi(
  request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
): ToolExecutionApi {
  const allowHighRisk = shouldAllowHighRiskToolProbe(request)
  const approve = (options?: ToolConfirmationDecisionOptions): boolean =>
    options?.approvalRisk !== 'high' || allowHighRisk
  const executionId = `tool-probe:${request.taskId}:${
    (request as { toolName?: string }).toolName ?? 'runtime-context'
  }`
  const taskId = `${executionId}:task`

  return {
    executionId,
    awaitConfirmation: async (message, _abortSignal, options) => {
      if (!approve(options)) {
        throw new AppError('PERMISSION', `Tool probe blocked confirmation: ${message}`)
      }
    },
    awaitConfirmationDecision: async (message, _abortSignal, options) => {
      if (!approve(options)) {
        return {
          approved: false,
          message: `Tool probe blocked confirmation: ${message}`,
          autoApproved: false,
        }
      }

      return {
        approved: true,
        message: null,
        autoApproved: options?.approvalRisk !== 'high',
      }
    },
    awaitUserInput: async () => {
      throw new AppError('EXECUTION_CONTEXT_MISSING', 'Tool probe 无法代替用户输入。')
    },
    createTask: () => {
      throw new AppError('EXECUTION_CONTEXT_MISSING', 'Tool probe 无法创建执行任务。')
    },
    startTask: () => {},
    completeTask: () => {},
    failTask: () => {},
    getCurrentTaskId: () => taskId,
    getCurrentTask: () => {
      throw new AppError('EXECUTION_CONTEXT_MISSING', 'Tool probe 没有真实执行任务。')
    },
    getCurrentPlan: () => [],
    updateCurrentPlan: () => [],
    getCurrentRecommendedAction: () => null,
    getCurrentExecutionAdvice: () => null,
    validateDelegation: () => ({
      allowed: false,
      allowedNextRoles: [],
      selectedPlanStepId: null,
      reason: 'Tool probe 不允许委派子任务。',
    }),
  }
}

export { buildProbeExecutionApi }
