import { z } from 'zod'

import { BrowserPageScriptBuilder } from '@velaros/browser-runtime'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { BrowserArtifactWriteCapability, BrowserControlCapability } from './Capabilities'
import { createArtifactManager, getActiveBrowserContext, requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'

/** 从页面表格提取 headers/rows 结构。 */
const browserExtractTable: VelaTool<{
  selector?: string
  tableIndex?: number
  maxRows?: number
  save?: boolean
  name?: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '从当前页面提取表格数据，返回 headers + rows 结构化数据。' +
      '比从 inspect_page 文本手动解析准确得多；支持 CSS selector 定位目标表格。' +
      '可通过 save=true 将结果保存为 extract 产物。',
  }),
  schema: z.object({
    selector: z.string().optional().describe('CSS selector 定位目标表格；省略时提取第一张表格'),
    tableIndex: z
      .number()
      .int()
      .min(0)
      .max(50)
      .optional()
      .describe('当页面有多张表格时，选择第几张（0-based）；默认 0'),
    maxRows: z.number().int().positive().max(2000).optional().describe('最多提取多少行，默认 200'),
    save: z.boolean().optional().describe('是否把提取结果保存为 extract 产物，默认 false'),
    name: z.string().min(1).max(120).optional().describe('save=true 时的产物名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ selector, tableIndex = 0, maxRows = 200, save, name }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 用统一脚本构建器生成页面端提取逻辑，避免工具里手写长脚本。
    const scripts = new BrowserPageScriptBuilder()
    const result = await ctx.browser.evaluateScript({
      script: scripts.buildTableExtractionScript({ selector, maxRows, tableIndex }),
      mode: 'expression',
      timeoutMs: 10000,
    })
    // save=true 时把本次提取结果沉淀到当前站点 extracts/ 目录。
    if (save) {
      const context = getActiveBrowserContext(ctx)
      await createArtifactManager(ctx).writeArtifact({
        context,
        kind: 'extract',
        format: 'json',
        content: `${JSON.stringify(result, null, 2)}\n`,
        name,
      })
    }
    return result
  },
}

/** 从页面列表/搜索结果提取结构化条目。 */
const browserExtractList: VelaTool<{
  selector?: string
  maxItems?: number
  save?: boolean
  name?: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '从当前页面提取列表项（标题 + 链接 + 描述），返回结构化数组。' +
      '适合新闻聚合、电商列表、搜索结果等高频场景，比手动解析文本可靠。' +
      '支持 CSS selector 精确定位，可通过 save=true 保存为 extract 产物。',
  }),
  schema: z.object({
    selector: z
      .string()
      .optional()
      .describe('CSS selector 定位列表容器；省略时自动检测 ul/ol/article/.item 等常见结构'),
    maxItems: z.number().int().positive().max(500).optional().describe('最多提取多少条，默认 50'),
    save: z.boolean().optional().describe('是否把提取结果保存为 extract 产物，默认 false'),
    name: z.string().min(1).max(120).optional().describe('save=true 时的产物名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ selector, maxItems = 50, save, name }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 自动检测常见列表结构，也允许 selector 精确限定容器。
    const scripts = new BrowserPageScriptBuilder()
    const result = await ctx.browser.evaluateScript({
      script: scripts.buildListExtractionScript({ selector, maxItems }),
      mode: 'expression',
      timeoutMs: 10000,
    })
    // 可选保存便于后续 recipe、分析或人工回看。
    if (save) {
      const context = getActiveBrowserContext(ctx)
      await createArtifactManager(ctx).writeArtifact({
        context,
        kind: 'extract',
        format: 'json',
        content: `${JSON.stringify(result, null, 2)}\n`,
        name,
      })
    }
    return result
  },
}

/** 翻页提取列表数据，并合并多页结果。 */
const browserPaginateExtract: VelaTool<{
  selector?: string
  maxPages?: number
  maxItemsPerPage?: number
  nextPageSelector?: string
  save?: boolean
  name?: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '自动翻页并批量提取列表数据，合并多页结果到单个产物。' +
      '自动检测"下一页"按钮（支持自定义 nextPageSelector），直到无更多页面或达到 maxPages 上限。' +
      '每页用 browser_extract_list 提取，最终合并所有条目。',
  }),
  schema: z.object({
    selector: z.string().optional().describe('列表容器 CSS selector，透传给每页的 extract_list'),
    maxPages: z.number().int().positive().max(20).optional().describe('最多翻几页，默认 5'),
    maxItemsPerPage: z
      .number()
      .int()
      .positive()
      .max(500)
      .optional()
      .describe('每页最多提取多少条，默认 50'),
    nextPageSelector: z.string().optional().describe('下一页按钮的 CSS selector；省略时自动检测'),
    save: z.boolean().optional().describe('是否把合并结果保存为 extract 产物，默认 true'),
    name: z.string().min(1).max(120).optional().describe('产物名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    { selector, maxPages = 5, maxItemsPerPage = 50, nextPageSelector, save = true, name },
    ctx
  ) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 每页复用列表提取脚本，翻页只负责寻找/点击下一页按钮。
    const scripts = new BrowserPageScriptBuilder()
    const allItems: unknown[] = []
    let pagesVisited = 0
    // 默认 selector 覆盖英文/中文 aria-label 和常见 class 分页命名。
    const nextBtnSelector =
      nextPageSelector ||
      'a[rel="next"], button[aria-label*="next" i], button[aria-label*="下一页"], a[aria-label*="next" i], [class*="next"]:not([disabled]), [class*="pagination"] a:last-child'

    for (let page = 0; page < maxPages; page++) {
      ctx.abortSignal.throwIfAborted()
      pagesVisited++

      // 先提取当前页条目。
      const pageResult = await ctx.browser.evaluateScript({
        script: scripts.buildListExtractionScript({ selector, maxItems: maxItemsPerPage }),
        mode: 'expression',
        timeoutMs: 10000,
      })
      const items = (pageResult as { items?: unknown[] }).items ?? []
      allItems.push(...items)

      // 当前页没有条目时认为提取结束，避免空页继续翻。
      if (items.length === 0) break

      // 检查下一页按钮是否存在且未禁用。
      const hasNext = await ctx.browser.evaluateScript({
        script: `(() => { const el = document.querySelector(${JSON.stringify(nextBtnSelector)}); return !!(el && !el.getAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true') })()`,
        mode: 'expression',
        timeoutMs: 5000,
      })
      if (!(hasNext as { result?: boolean }).result) break

      // 点击下一页后短暂等待页面内容更新。
      await ctx.browser.evaluateScript({
        script: `(() => { const el = document.querySelector(${JSON.stringify(nextBtnSelector)}); if (el) { el.click(); return true } return false })()`,
        mode: 'expression',
        timeoutMs: 5000,
      })
      await TimerScope.sleep(1_200, { signal: ctx.abortSignal })
    }

    const summary = { pagesVisited, totalItems: allItems.length, items: allItems }
    // 默认保存批量提取结果，方便用户后续读取 artifact 而不是重新跑翻页。
    if (save) {
      const context = getActiveBrowserContext(ctx)
      await createArtifactManager(ctx).writeArtifact({
        context,
        kind: 'extract',
        format: 'json',
        content: `${JSON.stringify(summary, null, 2)}\n`,
        name,
      })
    }
    return summary
  },
}

/** 页面结构化抽取工具出口。 */
const browserExtractionTools = {
  browser_extract_table: browserExtractTable,
  browser_extract_list: browserExtractList,
  browser_paginate_extract: browserPaginateExtract,
}

export { browserExtractionTools }
