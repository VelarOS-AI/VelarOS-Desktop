import { AppError } from '@shared/error'
import type { ToolContext } from '../../ToolTypes'
import type {
  BrowserRecipeRunStepResult,
  BrowserRecipeStepPlan,
} from './BrowserRecipePlanHelper'

interface ExecuteBrowserRecipeStepsInput {
  stepPlan: BrowserRecipeStepPlan[]
  stopOnMiss?: boolean
}

async function executeBrowserRecipeSteps(
  input: ExecuteBrowserRecipeStepsInput,
  ctx: ToolContext
): Promise<BrowserRecipeRunStepResult[]> {
  const stepResults: BrowserRecipeRunStepResult[] = []

  for (const entry of input.stepPlan) {
    ctx.abortSignal.throwIfAborted()
    const { action, step } = entry
    if (!action) {
      stepResults.push({
        id: step.id,
        kind: step.kind,
        status: entry.status,
        action: null,
        message: entry.message,
        inputName: entry.inputName,
      })
      continue
    }

    const targetCss = action.target?.css ?? null
    const targetRole = action.target?.role ?? null
    const targetText = action.target?.text ?? null
    const selectorDesc = targetCss ?? targetText ?? targetRole ?? step.id

    const maxAttempts = Math.max(1, (step.retryCount ?? 0) + 1)
    let result = await ctx.browser.performTargetAction(action)
    for (let attempt = 1; !result.matched && attempt < maxAttempts; attempt++) {
      await new Promise<void>((res) => setTimeout(res, 300))
      ctx.abortSignal.throwIfAborted()
      result = await ctx.browser.performTargetAction(action)
    }

    if (!result.matched) {
      const retryNote = maxAttempts > 1 ? `（重试 ${maxAttempts - 1} 次后仍失败）` : ''
      const message = `target 未命中：${step.id}（尝试的 selector: ${selectorDesc}）${retryNote}`
      if (input.stopOnMiss !== false) {
        throw new AppError('VALIDATION', message)
      }

      stepResults.push({
        id: step.id,
        kind: step.kind,
        status: 'not_found',
        action: action.action,
        message,
        targetCss,
        targetRole,
        targetText,
        result,
      })
      continue
    }

    stepResults.push({
      id: step.id,
      kind: step.kind,
      status: 'executed',
      action: action.action,
      message: '已执行。',
      targetCss,
      targetRole,
      targetText,
      result,
    })
  }

  return stepResults
}

export { executeBrowserRecipeSteps }
