import { isBoolean, isPlainObject } from '@velaros/core'
import type { BrowserTargetActionResult } from '@velaros/core/types'

interface TargetActionEffectRecovery {
  source: 'target-action-effect'
  reason: 'no-observable-change'
  recommendedNextActions: Array<'inspect_page' | 'observe_actions'>
}

interface TargetActionBlockerRecovery {
  source: 'target-action-blocker'
  reason: 'covered'
  blockedBy: Nullable<string>
  recommendedNextActions: Array<'observe_actions' | 'inspect_page'>
}

/**
 * perform_target_action 结果注解:命中但无可观察变化时附 actionEffect,被遮挡时附
 * targetBlocker——纯指引,零浏览器副作用。
 *
 * 坐标恢复的唯一实现在 browser-tools/src/TargetActionRecovery.ts(工具内层,管线先跑,
 * Recipe 也复用)。本层曾有第二份同构恢复(工具内层失败后再截图+再点击,双倍副作用,
 * 也是两份实现双向漂移的结构根源),战役四已删——不要在增强层重新加恢复逻辑。
 */
export function annotateBrowserTargetActionMiss(input: {
  args: Record<string, unknown>
  result: BrowserTargetActionResult
}): BrowserTargetActionResult & {
  actionEffect?: TargetActionEffectRecovery
  targetBlocker?: TargetActionBlockerRecovery
} {
  const actionEffect = buildTargetActionEffectRecovery(input.args, input.result)
  if (input.result.matched) return actionEffect ? { ...input.result, actionEffect } : input.result
  const targetBlocker = buildTargetActionBlockerRecovery(input.args, input.result)
  if (targetBlocker) return { ...input.result, targetBlocker }
  return input.result
}

function buildTargetActionBlockerRecovery(
  args: Record<string, unknown>,
  result: BrowserTargetActionResult
): Nullable<TargetActionBlockerRecovery> {
  if (args.action !== 'click') return null
  if (result.failureReason !== 'covered') return null

  return {
    source: 'target-action-blocker',
    reason: 'covered',
    blockedBy: result.blockedBy?.trim() || null,
    recommendedNextActions: ['observe_actions', 'inspect_page'],
  }
}

function buildTargetActionEffectRecovery(
  args: Record<string, unknown>,
  result: BrowserTargetActionResult
): Nullable<TargetActionEffectRecovery> {
  const effect = result.effect
  if (args.action !== 'click') return null
  if (!result.matched || !effect?.observed) return null
  if (effect.urlChanged || effect.titleChanged || effect.textChanged) return null

  return {
    source: 'target-action-effect',
    reason: 'no-observable-change',
    recommendedNextActions: ['inspect_page', 'observe_actions'],
  }
}

export function isTargetActionResult(value: unknown): value is BrowserTargetActionResult {
  return (
    isPlainObject(value) &&
    ['click', 'fill', 'select', 'clear', 'select_all', 'scroll_into_view', 'focus', 'hover', 'check', 'uncheck'].includes(String(value.action)) &&
    isBoolean(value.matched)
  )
}
