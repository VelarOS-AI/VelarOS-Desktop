import { AppError } from '@velaros/core/error'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import type { BrowserRecipeRunStepResult, BrowserRecipeStepPlan } from './RecipePlan'
import type { ToolContext } from './Types'

/** 执行 recipe 步骤列表的入参。 */
interface ExecuteBrowserRecipeStepsInput {
  /** 已经由 plan helper 编译好的步骤计划。 */
  stepPlan: BrowserRecipeStepPlan[]
  /** target 未命中时是否立即抛错停止。 */
  stopOnMiss?: boolean
}

/** 顺序执行 recipe stepPlan 中的浏览器动作。 */
async function executeBrowserRecipeSteps(
  input: ExecuteBrowserRecipeStepsInput,
  ctx: ToolContext
): Promise<BrowserRecipeRunStepResult[]> {
  const stepResults: BrowserRecipeRunStepResult[] = []

  // recipe 操作必须串行执行，页面状态会随每一步改变。
  for (const entry of input.stepPlan) {
    ctx.abortSignal.throwIfAborted()
    const { action, step } = entry
    // 没有 action 的步骤是 skip/missing_input 预检结果，直接写入结果列表。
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

    // 保存 target 关键信息，方便 run record 解释未命中原因。
    const targetCss = (isPresent(action.target?.css) ? action.target?.css : null)
    const targetRole = (isPresent(action.target?.role) ? action.target?.role : null)
    const targetText = (isPresent(action.target?.text) ? action.target?.text : null)
    const selectorDesc = targetCss ?? targetText ?? targetRole ?? step.id

    const maxAttempts = Math.max(1, (step.retryCount ?? 0) + 1)
    // 首次执行失败时按 step.retryCount 做短间隔重试。
    let result = await ctx.browser.performTargetAction(action)
    for (let attempt = 1; !result.matched && attempt < maxAttempts; attempt++) {
      await TimerScope.sleep(300, { signal: ctx.abortSignal })
      ctx.abortSignal.throwIfAborted()
      result = await ctx.browser.performTargetAction(action)
    }

    // target 未命中时，默认中断；stopOnMiss=false 则记录 not_found 后继续后续步骤。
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

    // matched=true 代表 runtime 已完成点击或填充。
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
