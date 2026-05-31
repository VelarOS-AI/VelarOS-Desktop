import type { EvalRunMode } from './types'

/**
 * 人工同意闸门（deny-by-default）。
 *
 * 设计目标：哪怕其它一切失败，付费路径也绝不在无人批准时启动。
 *
 * 规则：
 * - 免费 provider（cost=free，mock/cassette）永远放行：不可能花钱。
 * - dry-run 永远放行：不调用模型。
 * - 付费 provider 的 real 跑必须同时满足：
 *   1. `VELAROS_EVAL_ENABLED === 'true'`（总开关，默认关）。
 *   2. CI 环境（`CI === 'true'`）下还需 `VELAROS_EVAL_APPROVED === 'true'`——
 *      该变量只应由受保护的 GitHub Environment 在人工 review 后注入。
 *   3. 本地（非 CI）下必须显式传 `--i-understand-this-costs-money`。
 */
export interface ApprovalContext {
  readonly mode: EvalRunMode
  readonly providerCost: 'free' | 'paid'
  readonly env: NodeJS.ProcessEnv
  readonly argv: readonly string[]
}

export interface ApprovalDecision {
  readonly approved: boolean
  readonly reason: string
}

const CONFIRM_FLAG = '--i-understand-this-costs-money'

export function evaluateApproval(context: ApprovalContext): ApprovalDecision {
  const { mode, providerCost, env, argv } = context

  if (providerCost === 'free') {
    return { approved: true, reason: '免费 provider（mock/cassette），无支出风险。' }
  }

  if (mode === 'dry-run') {
    return { approved: true, reason: 'dry-run 不调用模型。' }
  }

  if (env.VELAROS_EVAL_ENABLED !== 'true') {
    return {
      approved: false,
      reason: '总开关未开启：需要 VELAROS_EVAL_ENABLED=true 才允许付费 eval。',
    }
  }

  const isCi = env.CI === 'true'
  if (isCi) {
    if (env.VELAROS_EVAL_APPROVED === 'true') {
      return { approved: true, reason: 'CI 受保护环境已注入人工批准（VELAROS_EVAL_APPROVED）。' }
    }
    return {
      approved: false,
      reason:
        'CI 下未获人工批准：付费 eval 必须经受保护 Environment 的 required reviewers 注入 VELAROS_EVAL_APPROVED=true。',
    }
  }

  if (argv.includes(CONFIRM_FLAG)) {
    return { approved: true, reason: `本地已显式确认（${CONFIRM_FLAG}）。` }
  }

  return {
    approved: false,
    reason: `本地付费 eval 需要显式确认：追加 ${CONFIRM_FLAG} 参数。`,
  }
}
