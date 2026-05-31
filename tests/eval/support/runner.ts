import { evaluateApproval } from './approval'
import { createBudgetLedger } from './budget'
import { EvalBudgetError, EvalInfraError } from './errors'
import { writeCassette } from './io'
import type {
  EvalCase,
  EvalCaseOutcome,
  EvalCassette,
  EvalGenerateResult,
  EvalManifest,
  EvalProvider,
  EvalRunMode,
  EvalRunReport,
} from './types'

export interface RunEvalOptions {
  readonly manifest: EvalManifest
  readonly provider: EvalProvider
  readonly mode: EvalRunMode
  readonly env: NodeJS.ProcessEnv
  readonly argv: readonly string[]
  /** real 跑成功时把响应录制到该路径，供 mock 层回放。 */
  readonly recordCassettePath?: string
}

function scoreCase(evalCase: EvalCase, result: EvalGenerateResult): EvalCaseOutcome {
  const failures: string[] = []
  const { text } = result

  for (const needle of evalCase.expect.mustInclude ?? []) {
    if (!text.includes(needle)) {
      failures.push(`缺少必含片段：${JSON.stringify(needle)}`)
    }
  }
  for (const needle of evalCase.expect.mustNotInclude ?? []) {
    if (text.includes(needle)) {
      failures.push(`出现禁止片段：${JSON.stringify(needle)}`)
    }
  }

  return {
    caseId: evalCase.id,
    passed: failures.length === 0,
    failures,
    usage: result.usage,
  }
}

/**
 * 运行一次 eval。
 *
 * 闸门顺序（任何一步拦截都不花钱）：
 *   预算用例数 -> dry-run 估算短路 -> 人工同意 -> 逐用例(请求前预算刹车) -> 评分。
 *
 * 返回报告而非抛错；只有真正的基础设施异常才落到 `infra-error` 状态。
 */
export async function runEval(options: RunEvalOptions): Promise<EvalRunReport> {
  const { manifest, provider, mode, env, argv } = options
  const startedAt = new Date().toISOString()
  const startedMs = Date.now()
  const ledger = createBudgetLedger(manifest.budget)

  const baseReport = {
    manifest: manifest.name,
    mode,
    providerId: provider.id,
    estimatedMaxTokens: ledger.estimateMaxTokens(manifest.cases.length),
    startedAt,
  }

  const finish = (
    partial: Pick<EvalRunReport, 'status' | 'consumedTokens' | 'outcomes'> &
      Partial<Pick<EvalRunReport, 'skippedReason'>>
  ): EvalRunReport => ({
    ...baseReport,
    ...partial,
    durationMs: Date.now() - startedMs,
  })

  try {
    ledger.assertCaseCount(manifest.cases.length)
  } catch (error) {
    return finish({
      status: 'skipped',
      skippedReason: error instanceof Error ? error.message : String(error),
      consumedTokens: 0,
      outcomes: [],
    })
  }

  if (mode === 'dry-run') {
    return finish({ status: 'dry-run', consumedTokens: 0, outcomes: [] })
  }

  const approval = evaluateApproval({ mode, providerCost: provider.cost, env, argv })
  if (!approval.approved) {
    return finish({ status: 'skipped', skippedReason: approval.reason, consumedTokens: 0, outcomes: [] })
  }

  const outcomes: EvalCaseOutcome[] = []
  const recorded: EvalCassette = {}

  try {
    for (const evalCase of manifest.cases) {
      ledger.assertBeforeRequest()
      const maxOutputTokens = ledger.resolveMaxOutputTokens()
      if (maxOutputTokens <= 0) {
        throw new EvalBudgetError('剩余预算为 0，中止后续请求。')
      }

      const controller = new AbortController()
      const result = await provider.generate(
        {
          caseId: evalCase.id,
          system: evalCase.system,
          prompt: evalCase.prompt,
          maxOutputTokens,
        },
        controller.signal
      )

      ledger.record(result.usage)
      recorded[evalCase.id] = result
      outcomes.push(scoreCase(evalCase, result))
    }
  } catch (error) {
    if (error instanceof EvalInfraError) {
      return finish({
        status: 'infra-error',
        skippedReason: error.message,
        consumedTokens: ledger.consumedTokens(),
        outcomes,
      })
    }
    throw error
  }

  if (options.recordCassettePath) {
    writeCassette(options.recordCassettePath, recorded)
  }

  const allPassed = outcomes.every((outcome) => outcome.passed)
  return finish({
    status: allPassed ? 'passed' : 'regressed',
    consumedTokens: ledger.consumedTokens(),
    outcomes,
  })
}
