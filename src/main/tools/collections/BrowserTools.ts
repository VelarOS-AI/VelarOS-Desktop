import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../ToolTypes'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineRecursiveTraversalInput,
  requiredResultLimit,
} from '../utils/ToolInputBoundHelper'

function requireActiveBrowserSite(
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): void {
  if (!ctx.browser.isActive()) {
    throw new AppError(
      'VALIDATION',
      '当前还没有激活浏览器网站工作区，请先调用 enter_browser_site。'
    )
  }
}

const enterBrowserSite: VelaTool<{ url: string }> = {
  description:
    '打开并进入某个网站的浏览器会话。' +
    '会加载页面、把当前 session 的 browser mode 绑定到这个网站，并切换后续 browser 工具的私有文件目录。',
  schema: z.object({
    url: z.string().min(1).describe('当前要绑定的网站 URL'),
  }),
  permissions: ['network', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ url }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const browserContext = await ctx.browser.enterSite(url)

    return {
      active: true,
      browserContext,
      message: '已打开并进入当前网站的浏览器会话；如果之前已绑定其他网站，则已同步切换。',
    }
  },
}

const leaveBrowserSite: VelaTool<Record<string, never>> = {
  description:
    '退出当前浏览器网站工作区。' +
    '退出后当前 session 不再处于 browser mode，browser 专用文件工具也会失效。',
  schema: z.object({}),
  permissions: [],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    await ctx.browser.leaveSite()

    return {
      active: false,
      message: '已退出当前浏览器网站工作区。',
    }
  },
}

const getBrowserSiteContext: VelaTool<Record<string, never>> = {
  description: '查看当前 session 是否处于 browser mode，以及当前绑定的网站工作区信息。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => ({
    active: ctx.browser.isActive(),
    browserContext: ctx.browser.getContext(),
  }),
}

const browserInspectPage: VelaTool<{
  maxTextChars?: number
  includeHtml?: boolean
  maxHtmlChars?: number
}> = {
  description:
    '检查当前浏览器页面的可读内容。' +
    '返回标题、URL、meta description、正文文本、标题结构和链接摘要；适合理解真实网页状态。',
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
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ maxTextChars, includeHtml, maxHtmlChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.inspectPage({
      maxTextChars,
      includeHtml,
      maxHtmlChars,
    })
  },
}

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
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, width, height }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.captureScreenshot({
      path,
      width,
      height,
    })
  },
}

const browserListFiles: VelaTool<{
  path?: string
  recursive?: boolean
  maxDepth?: number
  limit: number
}> = {
  description:
    '列出当前网站浏览器工作区中的文件。' +
    '只能访问当前已激活网站目录，不能跨网站读取其他浏览器目录。',
  schema: z
    .object({
      path: z.string().optional().describe('相对于当前网站工作区的子路径'),
      recursive: z.boolean().optional().describe('是否递归列出'),
      maxDepth: z.number().int().min(0).max(12).optional().describe('递归最大深度'),
      limit: requiredResultLimit(500, '最多返回多少项'),
    })
    .superRefine(refineRecursiveTraversalInput),
  permissions: ['fs:read'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ path, recursive, maxDepth, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.listFiles({
      path,
      recursive,
      maxDepth,
      limit,
    })
  },
}

const browserReadFile: VelaTool<{
  path: string
  startLine?: number
  endLine?: number
  maxChars?: number
}> = {
  description:
    '读取当前网站浏览器工作区中的文件。' +
    '适合读取页面快照、recipe、提取结果和该网站的私有中间产物。',
  schema: z
    .object({
      path: z.string().min(1).describe('相对于当前网站工作区的文件路径'),
      startLine: optionalReadStartLine('起始行号，从 1 开始'),
      endLine: optionalReadEndLine('结束行号，包含该行'),
      maxChars: optionalReadMaxChars(200000, '最多返回多少字符'),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ path, startLine, endLine, maxChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.readFile(path, startLine, endLine, maxChars)
  },
}

const browserWriteFile: VelaTool<{ path: string; content: string; overwrite?: boolean }> = {
  description:
    '写入当前网站浏览器工作区中的文件。' +
    '只能写到当前网站目录，适合保存页面结构、自动化 recipe、提取结果和调试产物。' +
    '默认只创建新文件；如果要整体覆盖已有文件，必须显式传 overwrite=true。',
  schema: z.object({
    path: z.string().min(1).describe('相对于当前网站工作区的文件路径'),
    content: z.string().describe('要写入的 UTF-8 文本内容'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许整体覆盖'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, content, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.writeFile(path, content, { overwrite: overwrite === true })
  },
}

export const browserTools = {
  enter_browser_site: enterBrowserSite,
  leave_browser_site: leaveBrowserSite,
  get_browser_site_context: getBrowserSiteContext,
  browser_inspect_page: browserInspectPage,
  browser_capture_screenshot: browserCaptureScreenshot,
  browser_list_files: browserListFiles,
  browser_read_file: browserReadFile,
  browser_write_file: browserWriteFile,
}
