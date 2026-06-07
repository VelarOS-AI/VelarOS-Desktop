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

/** perform_target_action 未命中时，尝试 screenshot → bounds/coordinateMap → click_coordinates。 */
export async function recoverBrowserTargetActionMiss(input: {
  ctx: ToolExecutionPolicyContext
  args: Record<string, unknown>
  result: BrowserTargetActionResult
}): Promise<BrowserTargetActionResult & { selectorRecovery?: Record<string, unknown> }> {
  if (input.result.matched) return input.result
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
      error: error instanceof Error ? error.message : String(error),
    })
    return input.result
  }
}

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
  if (!isRecord(value)) return null

  const attributes = isRecord(value.attributes)
    ? Object.fromEntries(
        Object.entries(value.attributes).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      )
    : {}

  const css = typeof value.css === 'string' ? value.css : null
  const role = typeof value.role === 'string' ? value.role : null
  const text = typeof value.text === 'string' ? value.text : null
  const name = typeof value.name === 'string' ? value.name : null

  if (!css && !role && !text && !name && Object.keys(attributes).length === 0) return null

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
  if (css && label.selector && (label.selector === css || css.includes(label.selector))) {
    return true
  }

  const testId = target.attributes?.['data-testid'] ?? target.attributes?.['data-test']
  if (testId && label.selector?.includes(`data-testid="${testId}"`)) {
    return true
  }

  const targetText = normalizeMatchText(target.text)
  const labelText = normalizeMatchText(label.text)
  if (targetText && labelText && (labelText.includes(targetText) || targetText.includes(labelText))) {
    return true
  }

  const targetRole = target.role?.trim().toLowerCase()
  const labelRole = label.role?.trim().toLowerCase()
  if (targetRole && labelRole && targetRole === labelRole && (targetText ? labelText.includes(targetText) : true)) {
    return true
  }

  return false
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
  if (!isRecord(bounds) || bounds.found !== true) return null

  const centerX = readFiniteNumber(bounds.centerX)
  const centerY = readFiniteNumber(bounds.centerY)
  if (centerX === null || centerY === null) return null

  return { x: centerX, y: centerY }
}

function normalizeMatchText(value: Nullable<string> | undefined): string {
  return value?.trim().toLowerCase() ?? ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function readFiniteNumber(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function isTargetActionResult(value: unknown): value is BrowserTargetActionResult {
  return (
    isRecord(value) &&
    (value.action === 'click' || value.action === 'fill') &&
    typeof value.matched === 'boolean'
  )
}

export { isTargetActionResult }
