/**
 * 浏览器页面舞台的纯逻辑层：缩放 clamp、注入脚本常量、元素选择器消息解析与归一化。
 * 全部为无副作用纯函数/常量，从 useBrowserPageStageActions 抽出以收敛 god-hook。
 *
 * ## 这里是**页面 → 宿主的信任边界**（§1.8 边界解析一次）
 * `normalizeBrowserElementSelection*` 与 `readBrowserZoomInputAction` 的入参来自**目标网页**：
 * 页面里任何脚本都能往 console 里写同样的前缀、塞任意形状的 JSON。所以这一层的形状是刻意的：
 *  - 入参一律 `any`（真·动态边界，编一个假类型只会骗下游），出参一律是收窄后的契约类型；
 *  - **缺字段给默认值、坏字段丢弃，绝不抛**——一个恶意/异常页面不该让拾取器整体失效；
 *  - `readPickerStringMap` 截断到 24 个键：属性表来自页面，不设上限等于让页面决定我们的内存与渲染量。
 * 归一化之后的值才允许进 React 状态。**不要在 hook 里直接消费 `JSON.parse` 的结果绕过这层。**
 *
 * `BrowserPageZoomWheelConsolePrefix` 是**旧桥接的前缀**，只出现在读取侧：webview 里可能还挂着上个版本
 * 注入的桥（新桥注入时会 dispose 它，但 dispose 之前的事件仍会到）。新代码一律用 `...InputConsolePrefix`。
 */
import type {
  BrowserElementSelection,
  BrowserElementSelectionStep,
  BrowserPageZoomOptions,
} from '@velaros-ai/browser/core/contracts'
import {
  isArray,
  isEmpty,
  isFiniteNumber,
  isNumber,
  isPlainObject,
  isString,
  Log,
  optionalWhen,
} from '@velaros-ai/core'

export const BrowserPageZoomDefaultFactor = 1
export const BrowserPageZoomDefaultStep = 0.1
export const BrowserPageZoomMinFactor = 0.25
export const BrowserPageZoomMaxFactor = 3
export const BrowserPageZoomOverlayDurationMs = 2600
export const BrowserElementPickerConsolePrefix = '__VELAROS_ELEMENT_PICKER__:'
export const BrowserPageZoomInputConsolePrefix = '__VELAROS_PAGE_ZOOM_INPUT__:'
export const BrowserPageZoomWheelConsolePrefix = '__VELAROS_PAGE_ZOOM_WHEEL__:'
export const BrowserPageZoomInputDedupeMs = 80
export const BrowserPageZoomWheelThreshold = 10
export const BrowserPageZoomWheelMinDelta = 0.75
export const BrowserPageZoomWheelCooldownMs = 90
export const BrowserPageZoomWheelGestureResetMs = 160

const log = Log.tag('browser-page-stage-pure')

export type BrowserElementSelectionBase = Omit<BrowserElementSelection, 'interactionSteps'>

export function clampPageZoomFactor(value: LooseOptional<number>, fallback = 1): number {
  if (!isNumber(value)) return fallback

  return Math.min(
    Math.max(Math.round(value * 100) / 100, BrowserPageZoomMinFactor),
    BrowserPageZoomMaxFactor
  )
}

function clampPageZoomStep(value: LooseOptional<number>): number {
  if (!isNumber(value)) return BrowserPageZoomDefaultStep

  return Math.min(Math.max(Math.round(value * 100) / 100, 0.05), 0.5)
}

export function resolveNextPageZoomFactor(
  options: BrowserPageZoomOptions,
  currentZoomFactor: number
): number {
  const step = clampPageZoomStep(options.step)

  switch (options.action) {
    case 'in':
      return clampPageZoomFactor(currentZoomFactor + step)
    case 'out':
      return clampPageZoomFactor(currentZoomFactor - step)
    case 'reset':
      return BrowserPageZoomDefaultFactor
    case 'set':
      return clampPageZoomFactor(options.zoomFactor)
    default:
      return currentZoomFactor
  }
}

export function readPickerString(value: any, fallback = ''): string {
  return isString(value) ? value : fallback
}

export function readPickerNumber(value: any, fallback = 0): number {
  return isFiniteNumber(value) ? value : fallback
}

export function readPickerStringMap(value: any): Record<string, string> {
  if (!isPlainObject(value)) return {}

  return Object.fromEntries(
    Object.entries(value)
      .filter((entry): entry is [string, string] => isString(entry[1]))
      .slice(0, 24)
  )
}

export function readWebviewConsoleMessage(event: Event): string {
  const message = (event as Event & { message?: any }).message

  return isString(message) ? message : ''
}

export function readBrowserZoomInputAction(
  event: Event
): Nullable<BrowserPageZoomOptions['action']> {
  const message = readWebviewConsoleMessage(event)
  const prefix = [BrowserPageZoomInputConsolePrefix, BrowserPageZoomWheelConsolePrefix].find(
    (item) => message.startsWith(item)
  )

  if (!prefix) return null

  try {
    const payload = JSON.parse(message.slice(prefix.length))
    return payload?.action === 'in' || payload?.action === 'out' || payload?.action === 'reset'
      ? payload.action
      : null
  } catch (error) {
    log.debug('解析浏览器缩放输入消息失败', { error: String(error) })
    return null
  }
}

export function hasBrowserPageZoomModifier(event: KeyboardEvent | WheelEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey
}

export function isBrowserPageZoomTypingTarget(target: Nullable<EventTarget>): boolean {
  return (
    target instanceof HTMLElement && !!target.closest('input, textarea, [contenteditable="true"]')
  )
}

export function readBrowserPageZoomKeyAction(
  event: KeyboardEvent
): Nullable<BrowserPageZoomOptions['action']> {
  if (!hasBrowserPageZoomModifier(event) || isBrowserPageZoomTypingTarget(event.target)) return null

  const key = event.key
  const code = event.code
  if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd') return 'in'
  if (key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract') return 'out'
  if (key === '0' || code === 'Digit0' || code === 'Numpad0') return 'reset'

  return null
}

export function normalizeBrowserPageZoomWheelDelta(event: WheelEvent): number {
  const scale = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? window.innerHeight || 800 : 1

  return event.deltaY * scale
}

export function normalizeBrowserElementSelectionBase(
  value: any
): Nullable<BrowserElementSelectionBase> {
  if (!isPlainObject(value)) return null

  const rect = isPlainObject(value.rect) ? value.rect : null
  if (!rect) return null

  const target = isPlainObject(value.target)
    ? {
        css: isString(value.target.css) ? value.target.css : null,
        role: isString(value.target.role) ? value.target.role : null,
        text: isString(value.target.text) ? value.target.text : null,
        name: isString(value.target.name) ? value.target.name : null,
        attributes: readPickerStringMap(value.target.attributes),
      }
    : null

  return {
    id: readPickerString(value.id, `browser-element-${Date.now()}`),
    url: readPickerString(value.url),
    title: readPickerString(value.title),
    label: readPickerString(value.label, readPickerString(value.tagName, 'element')),
    tagName: readPickerString(value.tagName, 'element'),
    role: isString(value.role) ? value.role : null,
    text: readPickerString(value.text),
    selector: isString(value.selector) ? value.selector : null,
    attributes: readPickerStringMap(value.attributes),
    rect: {
      x: readPickerNumber(rect.x),
      y: readPickerNumber(rect.y),
      width: readPickerNumber(rect.width),
      height: readPickerNumber(rect.height),
      centerX: readPickerNumber(rect.centerX),
      centerY: readPickerNumber(rect.centerY),
    },
    viewportWidth: readPickerNumber(value.viewportWidth, 1),
    viewportHeight: readPickerNumber(value.viewportHeight, 1),
    target,
    capturedAt: readPickerNumber(value.capturedAt, Date.now()),
  }
}

export function normalizeBrowserElementSelectionStep(
  value: any,
  index: number
): Nullable<BrowserElementSelectionStep> {
  const normalized = normalizeBrowserElementSelectionBase(value)

  if (!normalized || !isPlainObject(value)) return null

  return {
    ...normalized,
    action: value.action === 'click' ? 'click' : 'select',
    sequence: readPickerNumber(value.sequence, index + 1),
  }
}

export function normalizeBrowserElementSelection(value: any): Nullable<BrowserElementSelection> {
  if (!isPlainObject(value)) return null

  const selection = isPlainObject(value.selection) ? value.selection : value
  const normalized = normalizeBrowserElementSelectionBase(selection)
  if (!normalized) return null

  const interactionSteps = isArray(selection.interactionSteps)
    ? selection.interactionSteps
        .map((step, index) => normalizeBrowserElementSelectionStep(step, index))
        .filter((step): step is BrowserElementSelectionStep => !!step)
    : []

  return {
    ...normalized,
    interactionSteps: optionalWhen(!isEmpty(interactionSteps), interactionSteps),
  }
}
