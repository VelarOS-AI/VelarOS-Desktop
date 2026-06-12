import { z } from 'zod'

import { isString } from '@velaros/core'
import type { BrowserElementQueryResult, BrowserPageDiagnostics } from '@velaros/core/types'
import { buildBrowserScreenshotOptions } from '@velaros/core/utils/BrowserScreenshotPolicy'
import { renderParameterDescription as parameterDescription } from '@velaros/core/utils/ToolDescription'

import { BrowserArtifactWriteCapability, BrowserObserveCapability } from './Capabilities'
import { requireActiveBrowserSite } from './Context'
import type { BrowserGetPageDiagnosticsInput, BrowserQueryElementsInput } from './Inspection'
import { browserGetPageDiagnosticsGuidedSchema, browserGetPageDiagnosticsSchema, browserQueryElementsGuidedSchema, browserQueryElementsSchema, normalizeBrowserGetPageDiagnosticsGuided, normalizeBrowserQueryElementsGuided } from './Inspection'
import { defineBrowserTool } from './Types'

/** 读取当前页面轻量状态，不做完整 DOM 抽取。 */
const browserGetPageState = defineBrowserTool<Record<string, never>>({
  name: 'browser_get_page_state',
  role: 'inspect',
  summary: '轻量查询当前浏览器页面状态。',
  suitable: ['需要在操作前快速确认 URL、标题、加载状态或最近导航错误。'],
  forbidden: ['不要用它读取页面正文或元素列表；需要内容时用 browser_inspect_page。'],
  usage: ['无需参数。'],
  examples: [{}],
  notes: ['比完整页面检查更轻。'],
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
})

/** 检查当前页面正文、标题、链接和可交互元素。 */
const browserInspectPage = defineBrowserTool<{
  maxTextChars?: number
  includeHtml?: boolean
  maxHtmlChars?: number
  maxElements?: number
}>({
  name: 'browser_inspect_page',
  role: 'inspect',
  summary: '检查当前浏览器页面的可读内容。',
  suitable: ['需要理解真实网页状态、正文、标题结构、链接摘要和主要交互元素。'],
  forbidden: ['不要用它执行页面动作或读取浏览器工作区文件。'],
  usage: ['按需设置 maxTextChars、maxElements；需要 HTML 时传 includeHtml=true。'],
  examples: [{ maxTextChars: 20000, maxElements: 120 }],
  notes: ['交互元素按常见控件优先排序。'],
  schema: z.object({
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe(
        parameterDescription({
          description: '最多返回多少正文字符。',
          notes: ['默认 20000。'],
        })
      ),
    includeHtml: z.boolean().optional().describe(
      parameterDescription({
        description: '是否同时返回裁剪后的 HTML。',
      })
    ),
    maxHtmlChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe(
        parameterDescription({
          description: '最多返回多少 HTML 字符。',
          usage: ['仅 includeHtml=true 时使用。'],
          notes: ['默认 30000。'],
        })
      ),
    maxElements: z
      .number()
      .int()
      .positive()
      .max(400)
      .optional()
      .describe(
        parameterDescription({
          description: '最多返回多少个交互元素。',
          usage: ['大型页面建议显式设置，避免上下文膨胀。'],
          notes: ['默认 80，最大 400。'],
        })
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
})

/** 截图当前页面并保存到 browser 工作区。 */
const browserCaptureScreenshot = defineBrowserTool<{
  path?: string
  width?: number
  height?: number
  waitForNetworkIdle?: boolean | number
  waitForDomStable?:
    | boolean
    | { stableFrames?: number; sampleIntervalMs?: number; maxWaitMs?: number }
  fullPage?: boolean | { enabled?: boolean; maxWidth?: number; maxHeight?: number }
  annotateElements?: boolean | { enabled?: boolean; maxElements?: number }
  compareWithPrevious?: boolean
}>({
  name: 'browser_capture_screenshot',
  role: 'inspect',
  summary: '截取当前浏览器页面并保存到网站工作区。',
  suitable: ['需要做视觉检查、调试、坐标定位或归档页面状态。'],
  forbidden: ['不要用截图替代可结构化读取的表格、列表或文本。'],
  protocol: ['截图前按需等待网络空闲或 DOM 稳定；截图后使用返回的坐标映射做点击定位。'],
  usage: ['可设置 width/height、fullPage、annotateElements 和等待选项。'],
  examples: [{ fullPage: true, annotateElements: true }],
  notes: ['图片保存到当前网站浏览器工作区。'],
  schema: z.object({
    path: z
      .string()
      .min(1)
      .max(180)
      .optional()
      .describe(
        parameterDescription({
          description: '截图保存到当前网站浏览器工作区内的相对路径。',
          notes: ['省略时写入默认 screenshots 目录。'],
        })
      ),
    width: z.number().int().min(320).max(3840).optional().describe(
      parameterDescription({
        description: '截图视口宽度。',
      })
    ),
    height: z.number().int().min(240).max(2160).optional().describe(
      parameterDescription({
        description: '截图视口高度。',
      })
    ),
    waitForNetworkIdle: z
      .union([z.boolean(), z.number().int().min(100).max(5000)])
      .optional()
      .describe(
        parameterDescription({
          description: '截图前等待网络空闲。',
          values: ['true：使用默认等待。', '数字：表示空闲毫秒数。'],
        })
      ),
    waitForDomStable: z
      .union([
        z.boolean(),
        z.object({
          stableFrames: z.number().int().min(3).max(16).optional(),
          sampleIntervalMs: z.number().int().min(16).max(250).optional(),
          maxWaitMs: z.number().int().min(250).max(8000).optional(),
        }),
      ])
      .optional()
      .describe(
        parameterDescription({
          description: '截图前等待 DOM/layout 连续多帧稳定。',
          usage: ['适合 SPA、动画和骨架屏页面。'],
        })
      ),
    fullPage: z
      .union([
        z.boolean(),
        z.object({
          enabled: z.boolean().optional(),
          maxWidth: z.number().int().min(320).max(32000).optional(),
          maxHeight: z.number().int().min(240).max(32000).optional(),
        }),
      ])
      .optional()
      .describe(
        parameterDescription({
          description: '是否截取完整页面可渲染范围。',
        })
      ),
    annotateElements: z
      .union([
        z.boolean(),
        z.object({
          enabled: z.boolean().optional(),
          maxElements: z.number().int().min(1).max(120).optional(),
        }),
      ])
      .optional()
      .describe(
        parameterDescription({
          description: '截图前是否临时给可交互元素绘制编号。',
          usage: ['用于视觉定位和坐标点击前确认。'],
        })
      ),
    compareWithPrevious: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '是否返回与上一次截图的轻量 diff 元数据。',
        })
      ),
  }),
  permissions: ['screen:capture', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    {
      path,
      width,
      height,
      waitForNetworkIdle,
      waitForDomStable,
      fullPage,
      annotateElements,
      compareWithPrevious,
    },
    ctx
  ) => {
    ctx.abortSignal.throwIfAborted()
    // 截图会写入站点工作区，因此需要 screen:capture 与 fs:write 权限。
    requireActiveBrowserSite(ctx)

    return ctx.browser.captureScreenshot(
      buildBrowserScreenshotOptions({
        path,
        width,
        height,
        waitForNetworkIdle,
        waitForDomStable,
        fullPage,
        annotateElements,
        compareWithPrevious,
        modelFacing: true,
      })
    )
  },
})

/** 按 CSS selector 查询元素并返回可复用 target hint。 */
const browserQueryElements = defineBrowserTool<BrowserQueryElementsInput>({
  name: 'browser_query_elements',
  role: 'inspect',
  summary: '用 CSS selector 查询当前页面元素。',
  suitable: ['需要读取列表、表格、组件文本、属性或可复用 target。'],
  forbidden: ['不要用它执行任意脚本或页面动作。'],
  usage: ['传 selector；按需传 attributes、includeHtml、limit。'],
  examples: [{ selector: "[data-testid=price]", limit: 10 }],
  notes: ['只使用受控查询接口。'],
  schema: browserQueryElementsSchema,
  surfaces: {
    preset: {
      role: 'inspect',
      summary: '用 CSS selector 查询当前页面元素。',
      suitable: ['只需要默认上限的元素文本和常用属性。'],
      forbidden: ['不要用它请求 HTML 或额外属性；需要时切到 guided/direct。'],
      usage: ['传 selector。'],
      examples: [{ selector: ".product-card" }],
      notes: ['默认最多返回 20 个匹配元素。'],
      schema: z.object({
        selector: z.string().min(1).max(1000).describe(
          parameterDescription({
            description: 'CSS selector。',
          })
        ),
      }),
      normalize: (input) => ({
        selector: isString(input.selector) ? input.selector : '',
        limit: 20,
      }),
    },
    guided: {
      role: 'inspect',
      summary: '用 CSS selector 查询元素并返回 target。',
      suitable: ['需要调整返回上限、属性或 HTML。'],
      forbidden: ['不要用它执行页面动作。'],
      usage: ['传 selector；limit 可省略。'],
      examples: [{ selector: "article", limit: 5, attributes: ["href"] }],
      notes: ['省略 limit 时默认 20。'],
      schema: browserQueryElementsGuidedSchema,
      normalize: normalizeBrowserQueryElementsGuided,
    },
  },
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
})

/** 读取页面诊断事件，如 console、加载错误和渲染异常。 */
const browserGetPageDiagnostics = defineBrowserTool<BrowserGetPageDiagnosticsInput>({
  name: 'browser_get_page_diagnostics',
  role: 'inspect',
  summary: '读取当前浏览器页面的诊断事件。',
  suitable: ['需要调试网页功能、前端报错、加载失败或自动化失败。'],
  forbidden: ['不要用它读取页面正文或网络响应体。'],
  usage: ['传 limit；读取后需要清空缓存时传 clear=true。'],
  examples: [{ limit: 100 }],
  notes: ['包含近期 console、加载错误和渲染异常。'],
  schema: browserGetPageDiagnosticsSchema,
  surfaces: {
    preset: {
      role: 'inspect',
      summary: '读取当前页面最近的诊断事件。',
      suitable: ['需要快速查看默认数量的页面诊断。'],
      forbidden: ['不要用它清空诊断缓存。'],
      usage: ['无需参数。'],
      examples: [{}],
      notes: ['默认返回最近 50 条。'],
      schema: z.object({}),
      normalize: () => ({
        limit: 50,
      }),
    },
    guided: {
      role: 'inspect',
      summary: '读取当前页面诊断事件。',
      suitable: ['需要调整诊断数量或读取后清空缓存。'],
      forbidden: ['不要用它调试非当前页面。'],
      usage: ['可传 limit 和 clear。'],
      examples: [{ limit: 80, clear: true }],
      notes: ['省略 limit 时默认 50。'],
      schema: browserGetPageDiagnosticsGuidedSchema,
      normalize: normalizeBrowserGetPageDiagnosticsGuided,
    },
  },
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
})

/** 查询 CSS selector 匹配的第一个元素的精确视口坐标（getBoundingClientRect）。 */
const browserGetElementBounds = defineBrowserTool<{
  selector: string
}>({
  name: 'browser_get_element_bounds',
  role: 'inspect',
  summary: '查询元素的精确视口坐标。',
  suitable: ['需要在坐标点击前定位元素的边界和中心点。'],
  forbidden: ['不要用它执行点击；点击用 browser_act action=click_coordinates 或 action=target。'],
  usage: ['传 CSS selector。'],
  examples: [{ selector: "button[type=submit]" }],
  notes: ['未匹配时返回 found=false。'],
  schema: z.object({
    selector: z.string().min(1).max(1000).describe(
      parameterDescription({
        description: '要查询的 CSS selector。',
      })
    ),
  }),
  permissions: ['network'],
  capabilities: BrowserObserveCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ selector }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const selectorLiteral = JSON.stringify(selector)
    return ctx.browser.evaluateScript({
      script: [
        `const el = document.querySelector(${selectorLiteral});`,
        `if (!el) return { found: false, selector: ${selectorLiteral} };`,
        'const r = el.getBoundingClientRect();',
        'return {',
        '  found: true,',
        `  selector: ${selectorLiteral},`,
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
})

/** 截取页面指定区域（selector 或 page-css 矩形）并保存 PNG。 */
const browserCaptureRegion = defineBrowserTool<{
  selector?: string
  x?: number
  y?: number
  width?: number
  height?: number
  path?: string
}>({
  name: 'browser_capture_region',
  role: 'inspect',
  summary: '截取页面指定区域的 PNG 截图。',
  suitable: [
    '需要保存某个 DOM 区块、卡片或图表的所见即所得截图。',
    'browser_capture_screenshot 全页/视口过大时使用。',
  ],
  forbidden: ['跨域 iframe 内区域无法截取。'],
  usage: ['传 selector；或传 x/y/width/height（page CSS 坐标）。'],
  examples: [{ selector: 'article.main', path: 'artifacts/screenshots/article.png' }],
  notes: ['坐标系为 page-css-px（含 scroll）。'],
  schema: z.object({
    selector: z.string().optional().describe(
      parameterDescription({
        description: '要截取区域的 CSS selector。',
        usage: ['与 x/y/width/height 二选一，优先 selector。'],
      })
    ),
    x: z.number().optional().describe(
      parameterDescription({
        description: '区域左上角 page CSS x 坐标。',
      })
    ),
    y: z.number().optional().describe(
      parameterDescription({
        description: '区域左上角 page CSS y 坐标。',
      })
    ),
    width: z.number().positive().optional().describe(
      parameterDescription({
        description: '区域宽度（page CSS px）。',
      })
    ),
    height: z.number().positive().optional().describe(
      parameterDescription({
        description: '区域高度（page CSS px）。',
      })
    ),
    path: z.string().optional().describe(
      parameterDescription({
        description: '保存相对路径。',
        notes: ['默认 artifacts/screenshots/region-<timestamp>.png。'],
      })
    ),
  }),
  permissions: ['screen:capture', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ selector, x, y, width, height, path }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    if (!selector?.trim() && !(Number.isFinite(x) && Number.isFinite(y) && width && height)) {
      throw new Error('browser_capture_region 需要 selector 或完整的 x/y/width/height。')
    }

    return ctx.browser.captureScreenshot(
      buildBrowserScreenshotOptions({
        path: path ?? `artifacts/screenshots/region-${Date.now()}.png`,
        region: { selector, x, y, width, height },
        modelFacing: true,
      })
    )
  },
})

/** 页面检查类工具出口。 */
const browserInspectionTools = {
  browser_get_page_state: browserGetPageState,
  browser_inspect_page: browserInspectPage,
  browser_capture_screenshot: browserCaptureScreenshot,
  browser_capture_region: browserCaptureRegion,
  browser_query_elements: browserQueryElements,
  browser_get_page_diagnostics: browserGetPageDiagnostics,
  browser_get_element_bounds: browserGetElementBounds,
}
export { browserInspectionTools }
