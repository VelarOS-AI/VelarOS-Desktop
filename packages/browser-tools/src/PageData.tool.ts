import { z } from 'zod'

import type { BrowserEvaluateScriptResult, BrowserPageStorageResult } from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import { requiredResultLimit } from '@velaros/core/utils/ToolInputBounds'

import { BrowserControlCapability, BrowserObserveCapability } from './Capabilities'
import { requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'
import { browserEvaluateScriptPresetSchema, browserEvaluateScriptSchema, browserReadPageStorageGuidedSchema, browserReadPageStorageSchema, normalizeBrowserEvaluateScriptPreset, normalizeBrowserReadPageStorageGuided } from './PageData'
import type { BrowserEvaluateScriptInput, BrowserEvaluateScriptPresetInput, BrowserReadPageStorageGuidedInput, BrowserReadPageStorageInput } from './PageData'

/** 读取网页上下文内可见的 localStorage/sessionStorage/cookie。 */
const browserReadPageStorage: VelaTool<BrowserReadPageStorageInput> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '读取当前页面可访问的浏览器存储。',
    suitable: ['需要检查页面 localStorage、sessionStorage 或 document.cookie。'],
    forbidden: ['不要用它读取 Electron、系统级 cookie 或其他站点存储。'],
    usage: ['传 limit；按需开启 includeCookies 或调整 maxValueChars。'],
    examples: ['读取存储：browser_read_page_storage({ includeCookies: true, limit: 50 })。'],
    notes: ['只在当前网页上下文内读取。'],
  }),
  schema: browserReadPageStorageSchema,
  surfaces: {
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description: '读取当前页面的浏览器存储。',
        suitable: ['需要调整读取范围或启用 cookie 读取。'],
        forbidden: ['不要用它读取当前页面之外的存储。'],
        usage: ['可传 includeLocalStorage、includeSessionStorage、includeCookies 和 limit。'],
        examples: ['guided({ includeCookies: true, limit: 80 })。'],
        notes: ['省略 limit 时默认每类 50 项。'],
      }),
      schema: browserReadPageStorageGuidedSchema,
      normalize: normalizeBrowserReadPageStorageGuided,
    },
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description: '用默认上限读取当前页面常用存储。',
        suitable: ['需要快速查看 localStorage 和 sessionStorage。'],
        forbidden: ['不要用它调整读取上限。'],
        usage: ['可传 includeCookies。'],
        examples: ['preset({ includeCookies: true })。'],
        notes: ['需要精细上限时切到 guided/direct。'],
      }),
      schema: z.object({
        includeCookies: z.boolean().optional().describe(
          parameterDescription({
            description: '是否读取 document.cookie。',
            notes: ['默认 false。'],
          })
        ),
      }),
      normalize: (input) => ({
        includeCookies: input.includeCookies,
        limit: 50,
      }),
    },
  },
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
const browserEvaluateScript: VelaTool<BrowserEvaluateScriptInput> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '在当前浏览器页面上下文执行 JavaScript。',
    suitable: ['需要完成其他 browser 工具未覆盖的页面检查或调试。'],
    forbidden: [
      '不要用它访问 Node、Electron 主进程或系统资源。',
      '不要在可用专用 browser 工具时优先写脚本。',
    ],
    protocol: ['先判断是否有专用工具；必须执行脚本时限制 timeoutMs 和 maxResultChars。'],
    usage: ['传 script；按脚本形态选择 mode。'],
    examples: ['读取标题：browser_evaluate_script({ script: "document.title", mode: "expression" })。'],
    notes: ['结果会结构化序列化并裁剪。'],
  }),
  schema: browserEvaluateScriptSchema,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description: '执行内置页面读取预设。',
        suitable: ['需要读取标题、URL、正文、selector 信息或 JSON-LD。'],
        forbidden: ['不要用它执行自定义 JavaScript。'],
        usage: ['传 preset；selector_* 预设按需传 selector 和 attribute。'],
        examples: ['preset({ preset: "selector_text", selector: ".title" })。'],
        notes: ['需要自定义脚本时切到 direct/expert。'],
      }),
      schema: browserEvaluateScriptPresetSchema,
      normalize: normalizeBrowserEvaluateScriptPreset,
    },
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description: '用预设读取页面数据。',
        suitable: ['需要用结构化参数读取常见页面信息。'],
        forbidden: ['不要用它表达任意脚本逻辑。'],
        usage: ['选择 preset；根据 preset 补 selector、attribute、limit 或 maxChars。'],
        examples: ['guided({ preset: "json_ld", limit: 5 })。'],
        notes: ['预设会转换为受控脚本执行。'],
      }),
      schema: browserEvaluateScriptPresetSchema,
      normalize: normalizeBrowserEvaluateScriptPreset,
    },
  },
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
