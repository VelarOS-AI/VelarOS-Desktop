import { EvalBudgetError } from './errors'
import type { EvalBudget, EvalTokenUsage } from './types'

/** 预算记账器：在每次请求前刹车，并累计 token 用量。 */
export interface BudgetLedger {
  /** 校验用例总数不超过 maxCases。run 开始时调用一次。 */
  readonly assertCaseCount: (count: number) => void
  /** 每次发请求前调用：累计 token 越界或墙钟超时立即抛 EvalBudgetError。 */
  readonly assertBeforeRequest: () => void
  /** 解析单次请求允许的 maxOutputTokens（取剩余预算与每例上限的较小值）。 */
  readonly resolveMaxOutputTokens: () => number
  /** 记录一次真实用量。 */
  readonly record: (usage: EvalTokenUsage) => void
  /** 当前累计消耗 token。 */
  readonly consumedTokens: () => number
  /** 估算最大可能消耗（用于 dry-run）。 */
  readonly estimateMaxTokens: (caseCount: number) => number
}

export function createBudgetLedger(budget: EvalBudget): BudgetLedger {
  let consumed = 0
  const startedAtMs = Date.now()

  const assertCaseCount = (count: number): void => {
    if (count > budget.maxCases) {
      throw new EvalBudgetError(
        `用例数 ${count} 超过预算上限 maxCases=${budget.maxCases}，拒绝执行。`
      )
    }
  }

  const assertBeforeRequest = (): void => {
    if (consumed >= budget.maxTotalTokens) {
      throw new EvalBudgetError(
        `累计 token ${consumed} 已达预算上限 maxTotalTokens=${budget.maxTotalTokens}，中止后续请求。`
      )
    }

    const elapsedMs = Date.now() - startedAtMs
    if (elapsedMs > budget.maxWallClockMs) {
      throw new EvalBudgetError(
        `墙钟耗时 ${elapsedMs}ms 超过预算上限 maxWallClockMs=${budget.maxWallClockMs}，中止后续请求。`
      )
    }
  }

  const resolveMaxOutputTokens = (): number => {
    const remaining = Math.max(0, budget.maxTotalTokens - consumed)
    return Math.min(budget.maxOutputTokensPerCase, remaining)
  }

  const record = (usage: EvalTokenUsage): void => {
    consumed += usage.inputTokens + usage.outputTokens
  }

  const estimateMaxTokens = (caseCount: number): number => {
    // 每例最坏情况：满额输出 + 一个保守的输入估算（按 maxOutputTokensPerCase 折半）。
    const perCaseInputEstimate = Math.ceil(budget.maxOutputTokensPerCase / 2)
    return Math.min(
      budget.maxTotalTokens,
      caseCount * (budget.maxOutputTokensPerCase + perCaseInputEstimate)
    )
  }

  return {
    assertCaseCount,
    assertBeforeRequest,
    resolveMaxOutputTokens,
    record,
    consumedTokens: () => consumed,
    estimateMaxTokens,
  }
}
