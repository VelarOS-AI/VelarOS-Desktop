/**
 * 升位 / 控制端重启 / merge 相关长异步 action：从 Dev Console page model 拆出，经显式 deps 注入。
 */
import { AppError } from '@shared/error'
import { useMemoizedFn } from '@hooks/generic'
import {
  executeApproveHostRestartRequest,
  restoreHostRestartRequestAfterApproveFailure,
} from '@/features/devConsole/hooks/selfIterationPromotion/executeApproveHostRestartRequest'
import { executeConfirmPromotionIntentMerge } from '@/features/devConsole/hooks/selfIterationPromotion/executeConfirmPromotionIntentMerge'
import { executeRestartSelfAndResumePromotion } from '@/features/devConsole/hooks/selfIterationPromotion/executeRestartSelfAndResumePromotion'
import type { UseDevConsoleSelfIterationPromotionActionsInput } from '@/features/devConsole/hooks/useDevConsoleSelfIterationPromotionActions.types'

export type { UseDevConsoleSelfIterationPromotionActionsInput }

export function useDevConsoleSelfIterationPromotionActions(
  input: UseDevConsoleSelfIterationPromotionActionsInput
): {
  handleRestartSelfAndResume: (
    promotionReason?: string,
    options?: {
      modelRequiresHostRestart?: boolean
      modelRestartReason?: LooseOptional<string>
    }
  ) => Promise<boolean>
  handleConfirmPromotionIntentMerge: () => Promise<void>
  handleApproveHostRestartRequest: () => Promise<void>
} {
  const handleRestartSelfAndResume = useMemoizedFn(
    async (
      promotionReason?: string,
      options: {
        modelRequiresHostRestart?: boolean
        modelRestartReason?: LooseOptional<string>
      } = {}
    ): Promise<boolean> => {
      const { mergeDevConsole, messageLatest, tLatest } = input
      try {
        return await executeRestartSelfAndResumePromotion(input, promotionReason, options)
      } catch (error) {
        mergeDevConsole({ isRestartingSelf: false })
        messageLatest.current.open({
          title: tLatest.current('devConsole.restartSelfFailedTitle'),
          description: AppError.from(error).message,
          tone: 'error',
          showClose: true,
        })
        return false
      }
    }
  )

  const handleConfirmPromotionIntentMerge = useMemoizedFn(async (): Promise<void> => {
    const { messageLatest, tLatest } = input
    try {
      await executeConfirmPromotionIntentMerge(input, handleRestartSelfAndResume)
    } catch (error) {
      messageLatest.current.open({
        title: tLatest.current('devConsole.promotionIntentMergeFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  })

  const handleApproveHostRestartRequest = useMemoizedFn(async (): Promise<void> => {
    const { hostRestartRequest, mergeDevConsole, messageLatest, tLatest } = input
    if (!hostRestartRequest) {
      return
    }

    const request = hostRestartRequest
    try {
      await executeApproveHostRestartRequest(input)
    } catch (error) {
      restoreHostRestartRequestAfterApproveFailure(mergeDevConsole, request)
      messageLatest.current.open({
        title: tLatest.current('devConsole.restartSelfFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  })

  return {
    handleRestartSelfAndResume,
    handleConfirmPromotionIntentMerge,
    handleApproveHostRestartRequest,
  }
}
