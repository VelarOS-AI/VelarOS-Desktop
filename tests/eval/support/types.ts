/**
 * Agent eval 公共类型。
 *
 * 这一层故意与 `@velaros/model-runtime` 解耦：eval harness 只认识一个最小的
 * provider 接口，真实 provider（默认 AirJelly）由 `provider.ts` 在 real 模式下解析。
 */

/** 单个 eval 用例。 */
export interface EvalCase {
  readonly id: string
  readonly system?: string
  readonly prompt: string
  readonly expect: EvalExpectation
}

/** 用例期望：纯确定性断言，不依赖随机外部状态。 */
export interface EvalExpectation {
  readonly mustInclude?: readonly string[]
  readonly mustNotInclude?: readonly string[]
}

/**
 * 预算上限（多层硬护栏之一）。
 *
 * 任意一项被突破都会让本次 run 失败关闭，绝不继续发请求。
 */
export interface EvalBudget {
  readonly maxCases: number
  readonly maxOutputTokensPerCase: number
  readonly maxTotalTokens: number
  readonly maxWallClockMs: number
  readonly maxConcurrency: number
}

/** eval 清单：一组用例 + 预算。 */
export interface EvalManifest {
  readonly name: string
  readonly budget: EvalBudget
  readonly cases: readonly EvalCase[]
}

/** 发给 provider 的最小请求。 */
export interface EvalGenerateRequest {
  readonly caseId: string
  readonly system?: string
  readonly prompt: string
  readonly maxOutputTokens: number
}

/** token 用量。free provider 也会回报（来自 cassette 记录），用于预算记账演练。 */
export interface EvalTokenUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

/** provider 生成结果。 */
export interface EvalGenerateResult {
  readonly text: string
  readonly usage: EvalTokenUsage
}

/**
 * eval provider 抽象。
 *
 * - `cost: 'free'`：不调用真实模型（mock/cassette），无需人工同意。
 * - `cost: 'paid'`：调用真实模型，必须经人工同意闸门 + 预算闸门。
 */
export interface EvalProvider {
  readonly id: string
  readonly cost: 'free' | 'paid'
  generate(request: EvalGenerateRequest, signal: AbortSignal): Promise<EvalGenerateResult>
}

/** cassette：caseId -> 录制的生成结果，用于确定性回放。 */
export type EvalCassette = Record<string, EvalGenerateResult>

/** 单用例评分结果。 */
export interface EvalCaseOutcome {
  readonly caseId: string
  readonly passed: boolean
  readonly failures: readonly string[]
  readonly usage: EvalTokenUsage
}

/** 整次 run 的报告。 */
export interface EvalRunReport {
  readonly manifest: string
  readonly mode: EvalRunMode
  readonly providerId: string
  readonly status: EvalRunStatus
  readonly skippedReason?: string
  readonly estimatedMaxTokens: number
  readonly consumedTokens: number
  readonly outcomes: readonly EvalCaseOutcome[]
  readonly startedAt: string
  readonly durationMs: number
}

export type EvalRunMode = 'dry-run' | 'real'

/**
 * run 状态：
 * - `skipped`：deny-by-default 闸门拦截（未同意 / kill-switch 关 / 预算超限），不花钱。
 * - `dry-run`：仅估算，未调用模型。
 * - `passed` / `regressed`：真跑后的质量结论（非阻塞，仅报告）。
 * - `infra-error`：provisioning / 网关 / 预算闸门等基础设施错误，绝不冒充质量回退。
 */
export type EvalRunStatus = 'skipped' | 'dry-run' | 'passed' | 'regressed' | 'infra-error'
