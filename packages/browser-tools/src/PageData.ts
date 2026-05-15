import { z } from 'zod'

import type {
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserPageStorageResult,
} from '@velaros/core/types'
import { requiredResultLimit } from '@velaros/core/utils/ToolInputBounds'

import { BrowserControlCapability, BrowserObserveCapability } from './Capabilities'
import { requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'

/** 读取网页上下文内可见的 localStorage/sessionStorage/cookie。 */
const browserReadPageStorage: VelaTool<{
  includeLocalStorage?: boolean
  includeSessionStorage?: boolean
  includeCookies?: boolean
  limit: number
  maxValueChars?: number
}> = {
  description:
    '读取当前页面可访问的 localStorage、sessionStorage 和 document.cookie。' +
    '只在当前网页上下文内读取，不访问 Electron/系统级 cookie 存储。',
  schema: z.object({
    includeLocalStorage: z.boolean().optional().describe('是否读取 localStorage；默认 true'),
    includeSessionStorage: z.boolean().optional().describe('是否读取 sessionStorage；默认 true'),
    includeCookies: z.boolean().optional().describe('是否读取 document.cookie；默认 false'),
    limit: requiredResultLimit(300, '每类最多返回多少项'),
    maxValueChars: z
      .number()
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe('每个值最多返回多少字符，默认 4000'),
  }),
  permissions: ['network'],
  capabilities: BrowserObserveCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (
    { includeLocalStorage, includeSessionStorage, includeCookies, limit, maxValueChars },
    ctx
  ): Promise<BrowserPageStorageResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 只读取页面 JS 可访问数据，不触碰 Electron 或系统 cookie jar。
    return ctx.browser.readPageStorage({
      includeLocalStorage,
      includeSessionStorage,
      includeCookies,
      limit,
      maxValueChars,
    })
  },
}

/** 在当前页面沙盒中执行受控 JavaScript。 */
const browserEvaluateScript: VelaTool<{
  script: string
  mode?: BrowserEvaluateScriptOptions['mode']
  timeoutMs?: number
  maxResultChars?: number
}> = {
  description:
    '在当前浏览器页面上下文执行 JavaScript 并返回结果。' +
    '用于其他 browser 工具未覆盖的页面检查或调试；运行在网页沙盒内，不提供 Node/Electron 主进程能力，结果会被结构化序列化并裁剪。',
  schema: z.object({
    script: z
      .string()
      .min(1)
      .max(20000)
      .describe(
        '要执行的 JS；mode=expression 时是表达式，mode=function-body 时是 async function body'
      ),
    mode: z.enum(['expression', 'function-body']).optional().describe('执行模式；默认 expression'),
    timeoutMs: z
      .number()
      .int()
      .positive()
      .max(30000)
      .optional()
      .describe('异步等待超时毫秒数，默认 5000'),
    maxResultChars: z
      .number()
      .int()
      .positive()
      .max(200000)
      .optional()
      .describe('结果 JSON 最多返回多少字符，默认 20000'),
  }),
  permissions: ['network'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    { script, mode, timeoutMs, maxResultChars },
    ctx
  ): Promise<BrowserEvaluateScriptResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // runtime 会限制执行环境、等待超时，并裁剪序列化后的返回值。
    return ctx.browser.evaluateScript({
      script,
      mode,
      timeoutMs,
      maxResultChars,
    })
  },
}

/** 页面数据类工具出口。 */
const browserPageDataTools = {
  browser_read_page_storage: browserReadPageStorage,
  browser_evaluate_script: browserEvaluateScript,
}

export { browserPageDataTools }
