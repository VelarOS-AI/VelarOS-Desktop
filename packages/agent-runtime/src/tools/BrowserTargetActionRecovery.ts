import {
  isBoolean,
  isFiniteNumber,
  isPlainObject,
  isPresent,
  isString,
  isTrue,
} from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserElementTargetHint,
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserScreenshotArtifact,
  BrowserScreenshotElementLabel,
  BrowserTargetActionResult,
} from '@velaros/core/types'
import { buildBrowserScreenshotOptions } from '@velaros/core/utils/BrowserScreenshotPolicy'

import type { ToolExecutionPolicyContext } from './ExecutionPolicy'

const log = logRuntime.tag('BrowserTargetActionRecovery')

interface BrowserTargetActionRecoveryBrowserApi {
  isActive(): boolean
  captureScreenshot(options?: BrowserCaptureScreenshotOptions): Promise<BrowserScreenshotArtifact>
  clickCoordinates(options: BrowserClickCoordinatesOptions): Promise<BrowserClickCoordinatesResult>
  evaluateScript(options: BrowserEvaluateScriptOptions): Promise<BrowserEvaluateScriptResult>
}

interface CoordinateClickPoint {
  x: number
  y: number
}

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

/** perform_target_action 未命中时，尝试 screenshot → bounds/coordinateMap → click_coordinates。 */
export async function recoverBrowserTargetActionMiss(input: {
  ctx: ToolExecutionPolicyContext
  args: Record<string, unknown>
  result: BrowserTargetActionResult
}): Promise<
  BrowserTargetActionResult & {
    selectorRecovery?: Record<string, unknown>
    actionEffect?: TargetActionEffectRecovery
    targetBlocker?: TargetActionBlockerRecovery
  }
> {
  const actionEffect = buildTargetActionEffectRecovery(input.args, input.result)
  if (input.result.matched) return actionEffect ? { ...input.result, actionEffect } : input.result
  const targetBlocker = buildTargetActionBlockerRecovery(input.args, input.result)
  if (targetBlocker) return { ...input.result, targetBlocker }
  if (input.args.action !== 'click') return input.result

  const browser = input.ctx.browser as BrowserTargetActionRecoveryBrowserApi
  if (!browser.isActive()) return input.result

  const target = readTargetHint(input.args.target)
  if (!target) return input.result

  try {
    const recovery = await tryCoordinateRecovery(browser, target, input.ctx.abortSignal)
    if (!recovery) return input.result

    return {
      ...input.result,
      matched: true,
      selectorRecovery: recovery,
    }
  } catch (error) {
    log.warn('browser target action coordinate recovery failed', {
      error: AppError.getMessage(error),
    })
    return input.result
  }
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

// 镜像警示:browser-tools/src/TargetActionRecovery.ts 是工具内层同构实现(它在管线里先跑,
// 本增强层只兜它失败后的第二轮)。covered 短路/异常降级/abort 检查两边必须保持一致。
async function tryCoordinateRecovery(
  browser: BrowserTargetActionRecoveryBrowserApi,
  target: BrowserElementTargetHint,
  abortSignal: AbortSignal
): Promise<Nullable<Record<string, unknown>>> {
  abortSignal.throwIfAborted()

  const screenshot = await browser.captureScreenshot(
    buildBrowserScreenshotOptions({
      path: `artifacts/screenshots/recovery/target-action-${Date.now()}.png`,
      modelFacing: true,
      annotateElements: true,
    })
  )

  const labels = screenshot.metadata?.elementLabels ?? []
  const clickPoint =
    findClickPointFromLabels(labels, target) ?? (await findClickPointFromBounds(browser, target))

  if (!clickPoint) return null

  abortSignal.throwIfAborted()
  await browser.clickCoordinates({
    x: clickPoint.x,
    y: clickPoint.y,
  })

  return {
    source: 'selector-coordinate-recovery',
    screenshotPath: screenshot.relativePath,
    x: clickPoint.x,
    y: clickPoint.y,
  }
}

function readTargetHint(value: unknown): Nullable<BrowserElementTargetHint> {
  if (!isPlainObject(value)) return null

  const attributes = isPlainObject(value.attributes)
    ? Object.fromEntries(
        Object.entries(value.attributes).filter(
          (entry): entry is [string, string] => isString(entry[1])
        )
      )
    : {}

  const css = isString(value.css) ? value.css : null
  const role = isString(value.role) ? value.role : null
  const text = isString(value.text) ? value.text : null
  const name = isString(value.name) ? value.name : null

  if (!css && !role && !text && !name && Object.keys(attributes).isEmpty) return null

  return { css, role, text, name, attributes }
}

function findClickPointFromLabels(
  labels: BrowserScreenshotElementLabel[],
  target: BrowserElementTargetHint
): Nullable<CoordinateClickPoint> {
  const matched = labels.find((label) => matchesElementLabel(label, target))
  if (!matched) return null

  return {
    x: Math.round(matched.x + matched.width / 2),
    y: Math.round(matched.y + matched.height / 2),
  }
}

function matchesElementLabel(
  label: BrowserScreenshotElementLabel,
  target: BrowserElementTargetHint
): boolean {
  const css = target.css?.trim()
  if (css && label.selector && (label.selector === css || css.includes(label.selector))) return true

  const testId = target.attributes?.['data-testid'] ?? target.attributes?.['data-test']
  if (testId && label.selector?.includes(`data-testid="${testId}"`)) return true

  const targetText = normalizeMatchText(target.text)
  const labelText = normalizeMatchText(label.text)
  if (targetText && labelText && (labelText.includes(targetText) || targetText.includes(labelText))) return true

  const targetRole = target.role?.trim().toLowerCase()
  const labelRole = label.role?.trim().toLowerCase()

  return !!(
    targetRole &&
    labelRole &&
    targetRole === labelRole &&
    (!targetText || labelText.includes(targetText))
  )
}

async function findClickPointFromBounds(
  browser: BrowserTargetActionRecoveryBrowserApi,
  target: BrowserElementTargetHint
): Promise<Nullable<CoordinateClickPoint>> {
  const css = target.css?.trim()
  if (!css) return null

  const selectorLiteral = JSON.stringify(css)
  const evaluated = await browser.evaluateScript({
    script: [
      `const el = document.querySelector(${selectorLiteral});`,
      `if (!el) return { found: false };`,
      'const r = el.getBoundingClientRect();',
      'return {',
      '  found: true,',
      '  centerX: Math.round(r.x + r.width / 2),',
      '  centerY: Math.round(r.y + r.height / 2),',
      '};',
    ].join('\n'),
    mode: 'function-body',
  })

  const bounds = evaluated.result
  if (!isPlainObject(bounds) || !isTrue(bounds.found)) return null

  const centerX = readFiniteNumber(bounds.centerX)
  const centerY = readFiniteNumber(bounds.centerY)
  if (!isPresent(centerX) || !isPresent(centerY)) return null

  return { x: centerX, y: centerY }
}

function normalizeMatchText(value: Nullable<string> | undefined): string {
  return value?.trim().toLowerCase() ?? ''
}

function readFiniteNumber(value: unknown): Nullable<number> {
  return isFiniteNumber(value) ? value : null
}

function isTargetActionResult(value: unknown): value is BrowserTargetActionResult {
  return (
    isPlainObject(value) &&
    ['click', 'fill', 'select', 'clear', 'select_all', 'scroll_into_view', 'focus', 'hover', 'check', 'uncheck'].includes(String(value.action)) &&
    isBoolean(value.matched)
  )
}

export { isTargetActionResult }
