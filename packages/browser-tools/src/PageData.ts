import { z } from 'zod'

import type { BrowserEvaluateScriptResult, BrowserPageStorageResult } from '@velaros/core/types'
import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import { requiredResultLimit } from '@velaros/core/utils/ToolInputBounds'

import { BrowserControlCapability, BrowserObserveCapability } from './Capabilities'
import { requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'

const browserReadPageStorageSchema = z.object({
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
})

type BrowserReadPageStorageInput = z.infer<typeof browserReadPageStorageSchema>

const browserReadPageStorageGuidedSchema = browserReadPageStorageSchema.extend({
  limit: z.number().int().positive().max(300).optional().describe('每类最多返回多少项，默认 50'),
})

type BrowserReadPageStorageGuidedInput = z.infer<typeof browserReadPageStorageGuidedSchema>

function normalizeBrowserReadPageStorageGuided(
  input: BrowserReadPageStorageGuidedInput
): BrowserReadPageStorageInput {
  return {
    ...input,
    limit: input.limit ?? 50,
  }
}

const browserEvaluateScriptSchema = z.object({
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
})

type BrowserEvaluateScriptInput = z.infer<typeof browserEvaluateScriptSchema>

const browserEvaluateScriptPresetSchema = z
  .object({
    preset: z
      .enum([
        'title',
        'url',
        'body_text',
        'selector_text',
        'selector_attribute',
        'selector_count',
        'selector_visible',
        'json_ld',
      ])
      .describe('常用页面读取动作；需要任意 JS 时切到 direct/expert。'),
    selector: z.string().min(1).max(1000).optional().describe('selector_* 预设使用的 CSS selector'),
    attribute: z.string().min(1).max(120).optional().describe('selector_attribute 使用的属性名'),
    limit: z.number().int().positive().max(100).optional().describe('最多返回多少项，默认 20'),
    maxChars: z
      .number()
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe('最多返回多少字符，默认 4000'),
  })
  .superRefine((input, issueCtx) => {
    const needsSelector = input.preset.startsWith('selector_')
    if (needsSelector && !input.selector?.trim()) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['selector'],
        message: 'selector_* 预设必须提供 selector。',
      })
    }
    if (input.preset === 'selector_attribute' && !input.attribute?.trim()) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attribute'],
        message: 'selector_attribute 预设必须提供 attribute。',
      })
    }
  })

type BrowserEvaluateScriptPresetInput = z.infer<typeof browserEvaluateScriptPresetSchema>

function normalizeBrowserEvaluateScriptPreset(
  input: BrowserEvaluateScriptPresetInput
): BrowserEvaluateScriptInput {
  const selector = JSON.stringify(input.selector ?? '')
  const attribute = JSON.stringify(input.attribute ?? '')
  const maxChars = input.maxChars ?? 4000
  const limit = input.limit ?? 20

  const scripts: Record<BrowserEvaluateScriptPresetInput['preset'], string> = {
    title: 'return { title: document.title || "" };',
    url: 'return { url: location.href };',
    body_text: [
      'const text = document.body?.innerText || "";',
      `return { text: text.slice(0, ${maxChars}), truncated: text.length > ${maxChars} };`,
    ].join('\n'),
    selector_text: [
      `const nodes = Array.from(document.querySelectorAll(${selector})).slice(0, ${limit});`,
      `return nodes.map((el, index) => { const text = el.innerText || el.textContent || ""; return { index, text: text.slice(0, ${maxChars}), truncated: text.length > ${maxChars} }; });`,
    ].join('\n'),
    selector_attribute: [
      `const nodes = Array.from(document.querySelectorAll(${selector})).slice(0, ${limit});`,
      `return nodes.map((el, index) => ({ index, value: el.getAttribute(${attribute}) }));`,
    ].join('\n'),
    selector_count: `return { count: document.querySelectorAll(${selector}).length };`,
    selector_visible: [
      `const el = document.querySelector(${selector});`,
      'if (!el) return { found: false, visible: false };',
      'const r = el.getBoundingClientRect();',
      'const style = getComputedStyle(el);',
      "return { found: true, visible: !!(r.width || r.height) && style.visibility !== 'hidden' && style.display !== 'none' };",
    ].join('\n'),
    json_ld: [
      `const nodes = Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0, ${limit});`,
      'return nodes.map((node, index) => {',
      '  try { return { index, ok: true, value: JSON.parse(node.textContent || "null") }; }',
      '  catch (error) { return { index, ok: false, error: String(error) }; }',
      '});',
    ].join('\n'),
  }

  return {
    script: scripts[input.preset],
    mode: 'function-body',
    timeoutMs: 5000,
    maxResultChars: Math.min(200000, Math.max(20000, maxChars * Math.min(limit, 20))),
  }
}

/** 读取网页上下文内可见的 localStorage/sessionStorage/cookie。 */
const browserReadPageStorage: VelaTool<BrowserReadPageStorageInput> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '读取当前页面可访问的 localStorage、sessionStorage 和 document.cookie。' +
      '只在当前网页上下文内读取，不访问 Electron/系统级 cookie 存储。',
  }),
  schema: browserReadPageStorageSchema,
  surfaces: {
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description:
          '读取当前页面的 localStorage/sessionStorage/cookie，limit 可省略，默认每类 50 项。',
      }),
      schema: browserReadPageStorageGuidedSchema,
      normalize: normalizeBrowserReadPageStorageGuided,
    },
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description: '用默认上限读取当前页面常用存储；需要精细上限时切到 guided/direct。',
      }),
      schema: z.object({
        includeCookies: z.boolean().optional().describe('是否读取 document.cookie，默认 false'),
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
    description:
      '在当前浏览器页面上下文执行 JavaScript 并返回结果。' +
      '用于其他 browser 工具未覆盖的页面检查或调试；运行在网页沙盒内，不提供 Node/Electron 主进程能力，结果会被结构化序列化并裁剪。',
  }),
  schema: browserEvaluateScriptSchema,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description:
          '执行内置页面读取预设，不暴露任意 JS；需要自定义脚本时说明原因后切到 direct/expert。',
      }),
      schema: browserEvaluateScriptPresetSchema,
      normalize: normalizeBrowserEvaluateScriptPreset,
    },
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description:
          '执行内置页面读取预设，不暴露任意 JS；支持标题、URL、正文、selector 文本/属性/计数/可见性、JSON-LD。',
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
