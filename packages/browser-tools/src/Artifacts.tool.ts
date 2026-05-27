import { z } from 'zod'

import type {
  BrowserWorkspaceArtifactFormat,
  BrowserWorkspaceArtifactKind,
} from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineRecursiveTraversalInput,
  requiredResultLimit,
} from '@velaros/core/utils/ToolInputBounds'

import { BrowserArtifactReadCapability, BrowserArtifactWriteCapability } from './Capabilities'
import { createArtifactManager, getActiveBrowserContext, requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'

/** 列出当前站点 browser 工作区文件。 */
const browserListFiles: VelaTool<{
  path?: string
  recursive?: boolean
  maxDepth?: number
  limit: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '列出当前网站浏览器工作区中的文件。',
    suitable: ['需要查看当前站点目录里的页面快照、recipe、提取结果或调试产物。'],
    forbidden: [
      '不要用它读取普通 session 工区或项目工作区文件。',
      '不要期待它跨站点访问其他浏览器工作区。',
    ],
    usage: ['传 path 缩小子目录；recursive=true 时传 maxDepth。'],
    examples: ['列出 recipe：browser_list_files({ path: "recipes", recursive: true, maxDepth: 2, limit: 50 })。'],
    notes: ['访问范围由当前激活网站决定。'],
  }),
  schema: z
    .object({
      path: z.string().optional().describe(
        parameterDescription({
          description: '相对于当前网站工作区的子路径。',
        })
      ),
      recursive: z.boolean().optional().describe(
        parameterDescription({
          description: '是否递归列出子目录。',
          usage: ['recursive=true 时必须传 maxDepth。'],
        })
      ),
      maxDepth: z.number().int().min(0).max(12).optional().describe(
        parameterDescription({
          description: '递归最大深度。',
          usage: ['仅 recursive=true 时需要。'],
        })
      ),
      limit: requiredResultLimit(500, '最多返回多少项'),
    })
    .superRefine(refineRecursiveTraversalInput),
  permissions: ['fs:read'],
  capabilities: BrowserArtifactReadCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ path, recursive, maxDepth, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 文件访问已经由 ToolBrowserApi 限制在当前站点目录。
    requireActiveBrowserSite(ctx)

    return ctx.browser.listFiles({
      path,
      recursive,
      maxDepth,
      limit,
    })
  },
}

/** 读取当前站点 browser 工作区文件。 */
const browserReadFile: VelaTool<{
  path: string
  startLine?: number
  endLine?: number
  maxChars?: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '读取当前网站浏览器工作区中的文件。',
    suitable: ['需要读取当前站点保存的页面快照、recipe、提取结果或调试产物。'],
    forbidden: [
      '不要用它读取普通 session 工区或项目工作区文件。',
      '不要无边界读取大文件。',
    ],
    usage: ['传 path，并用 endLine 或 maxChars 限制读取范围。'],
    examples: ['读取 recipe：browser_read_file({ path: "recipes/login.json", maxChars: 12000 })。'],
    notes: ['只能读取当前激活网站的浏览器工作区。'],
  }),
  schema: z
    .object({
      path: z.string().min(1).describe(
        parameterDescription({
          description: '相对于当前网站工作区的文件路径。',
        })
      ),
      startLine: optionalReadStartLine('起始行号，从 1 开始'),
      endLine: optionalReadEndLine('结束行号，包含该行'),
      maxChars: optionalReadMaxChars(200000, '最多返回多少字符'),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read'],
  capabilities: BrowserArtifactReadCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ path, startLine, endLine, maxChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // schema 强制 endLine/maxChars 至少有一个，避免无边界读取大文件。
    requireActiveBrowserSite(ctx)

    return ctx.browser.readFile(path, startLine, endLine, maxChars)
  },
}

/** 写入当前站点 browser 工作区文件。 */
const browserWriteFile: VelaTool<{ path: string; content: string; overwrite?: boolean }> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '写入当前网站浏览器工作区中的文件。',
    suitable: ['需要保存当前站点的页面结构、自动化 recipe、提取结果或调试产物。'],
    forbidden: [
      '不要把普通 session 临时文件写到浏览器工作区。',
      '不要在未确认内容时覆盖已有文件。',
    ],
    usage: ['传 path 和 content；覆盖已有文件时显式传 overwrite=true。'],
    examples: ['保存笔记：browser_write_file({ path: "notes/check.md", content: "...", overwrite: true })。'],
    notes: ['只能写入当前激活网站目录。'],
  }),
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '相对于当前网站工作区的文件路径。',
      })
    ),
    content: z.string().describe(
      parameterDescription({
        description: '要写入的 UTF-8 文本内容。',
      })
    ),
    overwrite: z.boolean().optional().describe(
      parameterDescription({
        description: '目标文件已存在时是否允许整体覆盖。',
      })
    ),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, content, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // overwrite 默认 false，防止误覆盖已有站点产物。
    requireActiveBrowserSite(ctx)

    return ctx.browser.writeFile(path, content, { overwrite: !!overwrite })
  },
}

/** 按 artifact 类型列出结构化浏览器产物。 */
const browserListArtifacts: VelaTool<{
  kind?: BrowserWorkspaceArtifactKind
  limit: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '列出当前网站浏览器工作区里的结构化 artifact。',
    suitable: ['需要按标准产物目录查找页面快照、recipe、提取结果、笔记或运行记录。'],
    forbidden: ['不要用它做普通文件遍历；普通路径列表用 browser_list_files。'],
    usage: ['可传 kind 限定产物类型；不传 kind 时遍历全部标准目录。'],
    examples: ['列出运行记录：browser_list_artifacts({ kind: "run", limit: 20 })。'],
    notes: ['返回的是 artifact 元数据，不读取完整内容。'],
  }),
  schema: z.object({
    kind: z
      .enum(['page', 'recipe', 'extract', 'note', 'run'])
      .optional()
      .describe(
        parameterDescription({
          description: '要查看的 artifact 类型。',
          values: [
            'page：页面快照。',
            'recipe：浏览器自动化 recipe。',
            'extract：结构化提取结果。',
            'note：人工或模型记录的说明。',
            'run：recipe 运行记录。',
          ],
        })
      ),
    limit: requiredResultLimit(300, '最多返回多少项'),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: BrowserArtifactReadCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ kind, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // ArtifactManager 会负责 manifest 与标准目录布局。
    return createArtifactManager(ctx).listArtifacts({
      context: getActiveBrowserContext(ctx),
      kind,
      limit,
    })
  },
}

/** 写入结构化 artifact，让调用方不用手工拼目录和扩展名。 */
const browserWriteArtifact: VelaTool<{
  kind: BrowserWorkspaceArtifactKind
  format: BrowserWorkspaceArtifactFormat
  content: string
  name?: string
  overwrite?: boolean
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '写入当前网站浏览器工作区的结构化 artifact。',
    suitable: ['需要保存页面快照、recipe、提取结果、笔记或运行日志，并由工具管理目录结构。'],
    forbidden: ['不要把非当前站点的产物写到这里。', '不要用它覆盖文件，除非明确传 overwrite=true。'],
    usage: ['传 kind、format 和 content；可传 name 自定义安全文件名。'],
    examples: ['保存提取结果：browser_write_artifact({ kind: "extract", format: "json", content: "{...}" })。'],
    notes: ['工具会按 kind 选择目录，并按 format 补文件扩展名。'],
  }),
  schema: z.object({
    kind: z
      .enum(['page', 'recipe', 'extract', 'note', 'run'])
      .describe(
        parameterDescription({
          description: '产物类型。',
          values: [
            'page：写入 pages/。',
            'recipe：写入 recipes/。',
            'extract：写入 extracts/。',
            'note：写入 notes/。',
            'run：写入 runs/。',
          ],
        })
      ),
    format: z
      .enum(['json', 'text', 'markdown', 'html'])
      .describe(
        parameterDescription({
          description: '产物格式。',
          values: [
            'json：保存为 .json。',
            'text：保存为 .txt。',
            'markdown：保存为 .md。',
            'html：保存为 .html。',
          ],
        })
      ),
    content: z.string().describe(
      parameterDescription({
        description: '要写入的 UTF-8 文本内容。',
      })
    ),
    name: z.string().min(1).max(120).optional().describe(
      parameterDescription({
        description: '可选产物名称。',
        notes: ['会规范化成安全文件名。'],
      })
    ),
    overwrite: z.boolean().optional().describe(
      parameterDescription({
        description: '目标 artifact 已存在时是否允许覆盖。',
      })
    ),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ kind, format, content, name, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // text/markdown 内容保持字符串；json/html 也按原始字符串写入，避免二次序列化。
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

/** 检查页面并保存 JSON 快照 artifact。 */
const browserSavePageSnapshot: VelaTool<{
  name?: string
  includeHtml?: boolean
  maxTextChars?: number
  maxHtmlChars?: number
  overwrite?: boolean
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '检查当前页面并保存 JSON 页面快照。',
    suitable: ['需要沉淀当前页面结构，供后续 recipe 生成、调试或回看。'],
    forbidden: ['不要用它保存普通笔记或非页面内容。'],
    protocol: ['到达目标页面后再保存快照；保存后读取返回路径用于后续 recipe 生成。'],
    usage: ['可传 name；需要 HTML 时传 includeHtml=true 并设置 maxHtmlChars。'],
    examples: ['保存快照：browser_save_page_snapshot({ name: "checkout", includeHtml: true, maxHtmlChars: 40000 })。'],
    notes: ['快照写入当前站点 pages/ 目录。'],
  }),
  schema: z.object({
    name: z.string().min(1).max(120).optional().describe(
      parameterDescription({
        description: '可选快照名称。',
        notes: ['省略时根据标题或时间戳生成。'],
      })
    ),
    includeHtml: z.boolean().optional().describe(
      parameterDescription({
        description: '是否把裁剪后的 HTML 一起保存到快照里。',
      })
    ),
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe(
        parameterDescription({
          description: '最多保存多少正文字符。',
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
          description: '最多保存多少 HTML 字符。',
          usage: ['仅 includeHtml=true 时使用。'],
        })
      ),
    overwrite: z.boolean().optional().describe(
      parameterDescription({
        description: '目标快照已存在时是否允许覆盖。',
      })
    ),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ name, includeHtml, maxTextChars, maxHtmlChars, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 先复用 inspectPage 获取结构化页面信息，再交给 ArtifactManager 命名和落盘。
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

/** browser 工作区文件/artifact 工具出口。 */
const browserArtifactTools = {
  browser_list_files: browserListFiles,
  browser_list_artifacts: browserListArtifacts,
  browser_read_file: browserReadFile,
  browser_write_file: browserWriteFile,
  browser_write_artifact: browserWriteArtifact,
  browser_save_page_snapshot: browserSavePageSnapshot,
}
export { browserArtifactTools }
