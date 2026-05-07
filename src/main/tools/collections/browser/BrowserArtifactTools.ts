import { z } from 'zod'
import type { BrowserWorkspaceArtifactFormat, BrowserWorkspaceArtifactKind } from '@shared/types'
import type { VelaTool } from '../../ToolTypes'
import {
  createArtifactManager,
  getActiveBrowserContext,
  requireActiveBrowserSite,
} from './BrowserToolContext'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineRecursiveTraversalInput,
  requiredResultLimit,
} from '../../utils/ToolInputBoundHelper'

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

const browserListArtifacts: VelaTool<{
  kind?: BrowserWorkspaceArtifactKind
  limit: number
}> = {
  description:
    '列出当前网站浏览器工区里的结构化 artifact。' +
    '如果指定 kind，就只看对应目录；否则会遍历 pages/recipes/extracts/notes/runs。',
  schema: z.object({
    kind: z
      .enum(['page', 'recipe', 'extract', 'note', 'run'])
      .optional()
      .describe('要查看的 artifact 类型'),
    limit: requiredResultLimit(300, '最多返回多少项'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ kind, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return createArtifactManager(ctx).listArtifacts({
      context: getActiveBrowserContext(ctx),
      kind,
      limit,
    })
  },
}

const browserWriteArtifact: VelaTool<{
  kind: BrowserWorkspaceArtifactKind
  format: BrowserWorkspaceArtifactFormat
  content: string
  name?: string
  overwrite?: boolean
}> = {
  description:
    '把结构化浏览器产物写入当前网站工区。' +
    '适合保存页面快照、recipe、提取结果、笔记和运行日志，不需要手工管理目录结构。',
  schema: z.object({
    kind: z
      .enum(['page', 'recipe', 'extract', 'note', 'run'])
      .describe('产物类型，会自动落到对应目录'),
    format: z
      .enum(['json', 'text', 'markdown', 'html'])
      .describe('产物格式，会自动补对应文件扩展名'),
    content: z.string().describe('要写入的 UTF-8 文本内容'),
    name: z.string().min(1).max(120).optional().describe('可选名字；会自动规范化成安全文件名'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许覆盖'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ kind, format, content, name, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return createArtifactManager(ctx).writeArtifact({
      context: getActiveBrowserContext(ctx),
      kind,
      format,
      content: format === 'json' || format === 'html' ? content : `${content}`,
      name,
      overwrite,
    })
  },
}

const browserSavePageSnapshot: VelaTool<{
  name?: string
  includeHtml?: boolean
  maxTextChars?: number
  maxHtmlChars?: number
  overwrite?: boolean
}> = {
  description:
    '检查当前页面，并把页面快照以 JSON artifact 保存到当前网站工区的 pages/ 目录。' +
    '适合在每次到达新页面时沉淀页面结构，供后续 recipe 生成和调试复用。',
  schema: z.object({
    name: z.string().min(1).max(120).optional().describe('可选快照名字；默认用标题或时间戳生成'),
    includeHtml: z.boolean().optional().describe('是否把裁剪后的 HTML 一起保存到快照里'),
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('最多保存多少正文字符'),
    maxHtmlChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('includeHtml=true 时最多保存多少 HTML 字符'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许覆盖'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ name, includeHtml, maxTextChars, maxHtmlChars, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const inspection = await ctx.browser.inspectPage({
      maxTextChars,
      includeHtml,
      maxHtmlChars,
    })
    return createArtifactManager(ctx).savePageSnapshot({
      context: getActiveBrowserContext(ctx),
      inspection,
      name,
      overwrite,
    })
  },
}

const browserArtifactTools = {
  browser_list_files: browserListFiles,
  browser_list_artifacts: browserListArtifacts,
  browser_read_file: browserReadFile,
  browser_write_file: browserWriteFile,
  browser_write_artifact: browserWriteArtifact,
  browser_save_page_snapshot: browserSavePageSnapshot,
}

export { browserArtifactTools }
