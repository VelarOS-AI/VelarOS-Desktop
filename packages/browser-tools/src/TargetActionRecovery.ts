import type {
  BrowserElementTargetHint,
  BrowserScreenshotElementLabel,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
} from '@velaros/core/types'
import { buildBrowserScreenshotOptions } from '@velaros/core/utils/BrowserScreenshotPolicy'

import type { ToolContext } from './Types'

interface CoordinateClickPoint {
  x: number
  y: number
}

/** selector 未命中时，尝试通过截图标注或 bounds 查询做坐标点击恢复。 */
export async function performTargetActionWithRecovery(
  action: BrowserTargetActionOptions,
  ctx: ToolContext
): Promise<BrowserTargetActionResult & { selectorRecovery?: Record<string, unknown> }> {
  const result = await ctx.browser.performTargetAction(action)
  if (result.matched || action.action !== 'click') return result

  const recovery = await tryCoordinateRecovery(action.target, ctx)
  if (!recovery) return result

  return {
    ...result,
    matched: true,
    selectorRecovery: recovery,
  }
}

async function tryCoordinateRecovery(
  target: BrowserElementTargetHint,
  ctx: ToolContext
): Promise<Nullable<Record<string, unknown>>> {
  const screenshot = await ctx.browser.captureScreenshot(
    buildBrowserScreenshotOptions({
      path: `artifacts/screenshots/recovery/target-action-${Date.now()}.png`,
      modelFacing: true,
      annotateElements: true,
    })
  )
  const labels = screenshot.metadata?.elementLabels ?? []
  const clickPoint =
    findClickPointFromLabels(labels, target) ?? (await findClickPointFromBounds(target, ctx))
  if (!clickPoint) return null

  await ctx.browser.clickCoordinates({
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
  target: BrowserElementTargetHint,
  ctx: ToolContext
): Promise<Nullable<CoordinateClickPoint>> {
  const css = target.css?.trim()
  if (!css) return null

  const selectorLiteral = JSON.stringify(css)
  const bounds = await ctx.browser.evaluateScript({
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

  const payload = isRecord(bounds.result) ? bounds.result : bounds
  if (!isRecord(payload) || payload.found !== true) return null

  const centerX = readFiniteNumber(payload.centerX)
  const centerY = readFiniteNumber(payload.centerY)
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
