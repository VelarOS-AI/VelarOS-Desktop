import { z } from 'zod'

import type { BrowserElementQueryResult, BrowserPageDiagnostics } from '@velaros/core/types'
import { requiredResultLimit } from '@velaros/core/utils/ToolInputBounds'

import {
  BrowserArtifactWriteCapability,
  BrowserObserveCapability,
} from './Capabilities'
import { requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'

/** 读取当前页面轻量状态，不做完整 DOM 抽取。 */
const browserGetPageState: VelaTool<Record<string, never>> = {
  description:
    '轻量查询当前浏览器页面的 URL、title、加载状态和最近导航错误。' +
    '比 browser_inspect_page 快得多，适合在操作前快速确认页面是否正确加载。' +
    '返回 url、title、loadState（loaded/core/error/unknown）和 lastNavigationError。',
  schema: z.object({}),
  permissions: ['network'],
  capabilities: BrowserObserveCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (_args, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 页面状态依赖当前站点 session，执行前统一确认 browser mode 仍激活。
    requireActiveBrowserSite(ctx)
    return ctx.browser.getPageState()
  },
}

/** 检查当前页面正文、标题、链接和可交互元素。 */
const browserInspectPage: VelaTool<{
  maxTextChars?: number
  includeHtml?: boolean
  maxHtmlChars?: number
  maxElements?: number
}> = {
  description:
    '检查当前浏览器页面的可读内容。' +
    '返回标题、URL、meta description、正文文本、标题结构和链接摘要；适合理解真实网页状态。' +
    '交互元素默认返回 80 个（按 button/a/input/select 优先排序），大型页面无需全量获取；' +
    '需要更多元素时显式传入 maxElements，最大 400。',
  schema: z.object({
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('最多返回多少正文字符，默认 20000'),
    includeHtml: z.boolean().optional().describe('是否同时返回裁剪后的 HTML'),
    maxHtmlChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('includeHtml=true 时最多返回多少 HTML 字符，默认 30000'),
    maxElements: z
      .number()
      .int()
      .positive()
      .max(400)
      .optional()
      .describe(
        '最多返回多少个交互元素（interactiveElements），默认 80；按 button/a/input/select 优先排序；大型页面建议显式传入避免上下文膨胀'
      ),
  }),
  permissions: ['network'],
  capabilities: BrowserObserveCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ maxTextChars, includeHtml, maxHtmlChars, maxElements }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // inspect 是只读，但可能较重；入参上限由 schema 控制。
    requireActiveBrowserSite(ctx)

    return ctx.browser.inspectPage({
      maxTextChars,
      includeHtml,
      maxHtmlChars,
      maxElements,
    })
  },
}

/** 截图当前页面并保存到 browser 工作区。 */
const browserCaptureScreenshot: VelaTool<{
  path?: string
  width?: number
  height?: number
}> = {
  description:
    '截取当前浏览器页面的可视区域并保存到当前网站浏览器工作区。' +
    '返回截图绝对路径和相对路径，适合做视觉检查、调试和产物归档。',
  schema: z.object({
    path: z
      .string()
      .min(1)
      .max(180)
      .optional()
      .describe('截图保存到当前网站浏览器工作区内的相对路径；默认写入 artifacts/screenshots/'),
    width: z.number().int().min(320).max(3840).optional().describe('截图视口宽度'),
    height: z.number().int().min(240).max(2160).optional().describe('截图视口高度'),
  }),
  permissions: ['screen:capture', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, width, height }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 截图会写入站点工作区，因此需要 screen:capture 与 fs:write 权限。
    requireActiveBrowserSite(ctx)

    return ctx.browser.captureScreenshot({
      path,
      width,
      height,
    })
  },
}

/** 按 CSS selector 查询元素并返回可复用 target hint。 */
const browserQueryElements: VelaTool<{
  selector: string
  attributes?: string[]
  includeHtml?: boolean
  limit: number
  maxTextChars?: number
  maxHtmlChars?: number
}> = {
  description:
    '用安全的 CSS selector 查询当前页面元素并提取结构化信息。' +
    '不会执行任意脚本；适合读取列表、表格、特定组件文本、属性和可复用 target。',
  schema: z.object({
    selector: z
      .string()
      .min(1)
      .max(1000)
      .describe('CSS selector，例如 main article 或 [data-testid="price"]'),
    attributes: z
      .array(z.string().min(1).max(80))
      .max(20)
      .optional()
      .describe('要额外读取的属性名；默认读取常用定位属性'),
    includeHtml: z.boolean().optional().describe('是否返回每个元素裁剪后的 outerHTML'),
    limit: requiredResultLimit(100, '最多返回多少个匹配元素'),
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(20000)
      .optional()
      .describe('每个元素最多返回多少文本字符，默认 2000'),
    maxHtmlChars: z
      .number()
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe('includeHtml=true 时每个元素最多返回多少 HTML 字符，默认 5000'),
  }),
  permissions: ['network'],
  capabilities: BrowserObserveCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (input, ctx): Promise<BrowserElementQueryResult> => {
    ctx.abortSignal.throwIfAborted()
    // 仅调用受控查询接口，不执行任意页面脚本。
    requireActiveBrowserSite(ctx)

    return ctx.browser.queryElements(input)
  },
}

/** 读取页面诊断事件，如 console、加载错误和渲染异常。 */
const browserGetPageDiagnostics: VelaTool<{
  limit: number
  clear?: boolean
}> = {
  description:
    '读取当前浏览器页面的诊断事件。' +
    '返回近期 console 输出、页面加载错误和渲染进程异常；适合调试网页功能、前端报错和自动化失败。',
  schema: z.object({
    limit: requiredResultLimit(300, '最多返回多少条诊断事件'),
    clear: z.boolean().optional().describe('读取后是否清空已缓存的诊断事件'),
  }),
  permissions: ['network'],
  capabilities: BrowserObserveCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  // clear=true 会修改诊断缓存，因此不能并发。
  isConcurrencySafe: ({ clear }) => !clear,
  execute: async ({ limit, clear }, ctx): Promise<BrowserPageDiagnostics> => {
    ctx.abortSignal.throwIfAborted()
    // 诊断事件绑定当前受控页面。
    requireActiveBrowserSite(ctx)

    return ctx.browser.getPageDiagnostics({
      limit,
      clear,
    })
  },
}

/** 查询 CSS selector 匹配的第一个元素的精确视口坐标（getBoundingClientRect）。 */
const browserGetElementBounds: VelaTool<{
  selector: string
}> = {
  description:
    '查询当前页面中 CSS selector 匹配的第一个元素的精确视口坐标。' +
    '通过 getBoundingClientRect() 返回元素的 x、y、width、height 以及中心点坐标 centerX/centerY；' +
    '适合在坐标点击前精确定位元素，避免依赖截图猜坐标。' +
    '若 selector 未匹配到任何元素，返回 found: false。',
  schema: z.object({
    selector: z.string().min(1).max(1000).describe('要查询的 CSS selector'),
  }),
  permissions: ['network'],
  capabilities: BrowserObserveCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ selector }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.evaluateScript({
      script: [
        'const el = document.querySelector(' + JSON.stringify(selector) + ');',
        'if (!el) return { found: false, selector: ' + JSON.stringify(selector) + ' };',
        'const r = el.getBoundingClientRect();',
        'return {',
        '  found: true,',
        '  selector: ' + JSON.stringify(selector) + ',',
        '  x: Math.round(r.x),',
        '  y: Math.round(r.y),',
        '  width: Math.round(r.width),',
        '  height: Math.round(r.height),',
        '  centerX: Math.round(r.x + r.width / 2),',
        '  centerY: Math.round(r.y + r.height / 2),',
        '};',
      ].join('\n'),
      mode: 'function-body',
    })
  },
}

/** 页面检查类工具出口。 */
const browserInspectionTools = {
  browser_get_page_state: browserGetPageState,
  browser_inspect_page: browserInspectPage,
  browser_capture_screenshot: browserCaptureScreenshot,
  browser_query_elements: browserQueryElements,
  browser_get_page_diagnostics: browserGetPageDiagnostics,
  browser_get_element_bounds: browserGetElementBounds,
}

export { browserInspectionTools }
