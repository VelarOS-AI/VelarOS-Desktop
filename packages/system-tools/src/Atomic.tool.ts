import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '@velaros/core/utils/ToolDescription'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineRecursiveTraversalInput,
  requiredNonNegativeMaxDepth,
  requiredResultLimit,
} from '@velaros/core/utils/ToolInputBounds'

import { executeAtomicEdit } from './atomic/Edit.js'
import { executeAtomicGrep } from './atomic/Grep.js'
import { executeAtomicListDir } from './atomic/ListDir.js'
import { executeAtomicRead } from './atomic/Read.js'
import { executeAtomicWrite } from './atomic/Write.js'
import { defineSystemTool } from './Types.js'

const atomicRead = defineSystemTool<{
  path: string
  startLine?: number
  endLine?: number
  maxChars?: number
}>({
  name: 'atomic_read',
  role: 'inspect',
  summary: '有界读取系统任意路径上的文本文件。',
  suitable: [
    '需要读取日志、配置、命令输出或临时文件。',
    '需要按行范围或字符预算分页查看系统路径内容。',
  ],
  forbidden: [
    '不要读取二进制文件、目录或没有明确范围的大文件。',
  ],
  protocol: [
    '先确认目标路径来自用户、命令结果或可信上下文；再用 endLine 或 maxChars 做有界读取。',
    '返回 hasMore=true 时，用 nextStartLine 继续分页。',
    '需要编辑同一文件时，先用本工具确认 oldText，再调用 atomic_edit。',
  ],
  usage: [
    '传 path，并提供 endLine 或 maxChars；startLine 只用于续读或局部定位。',
  ],
  examples: [{ path: '/tmp/build.log', startLine: 1, endLine: 120 }],
  notes: ['支持绝对路径和 ~ 家目录展开；相对路径按用户家目录解析。'],
  schema: z
    .object({
      path: z.string().min(1).describe(
        parameterDescription({
          description: '要读取的文本文件路径。',
        })
      ),
      startLine: optionalReadStartLine(
        parameterDescription({ description: '可选起始行号（从 1 开始）。' })
      ),
      endLine: optionalReadEndLine(
        parameterDescription({ description: '可选结束行号；不传时必须传 maxChars。' })
      ),
      maxChars: optionalReadMaxChars(
        200_000,
        parameterDescription({ description: '最多返回的字符数。' })
      ),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read'],
  capabilities: {
    effectKind: 'read',
    readScopes: ['any'],
    filesystem: { read: 'any', write: 'none' },
    canReadArbitrarySource: true,
    concurrency: 'safe',
    phaseHints: ['Discovery', 'Replay'],
    reason: 'atomic read-only file access in the system workspace',
  },
  isConcurrencySafe: () => true,
  execute: async (input) => executeAtomicRead(input),
})

const atomicGrep = defineSystemTool<{
  path: string
  pattern: string
  regex?: boolean
  caseSensitive?: boolean
  limit: number
  maxDepth?: number
  maxResultsPerFile?: number
}>({
  name: 'atomic_grep',
  role: 'inspect',
  summary: '在系统路径上搜索文本匹配。',
  suitable: [
    '需要在 /tmp、~/.config 等系统路径中查找字符串或正则匹配。',
    '需要在单个系统文件或指定目录 subtree 内做轻量 grep。',
  ],
  forbidden: [
    '不要省略 limit 做开放式全盘搜索。',
    '不要用它按文件名/路径片段找文件；路径发现用 global_search 且 mode=paths。',
  ],
  protocol: [
    'path 可以是文件或目录；目录搜索会受 maxDepth 和 limit 约束。',
    '先用较小 limit 定位候选，再 atomic_read 查看上下文。',
  ],
  usage: [
    '传 path、pattern、limit；目录搜索可传 maxDepth 和 maxResultsPerFile。',
    'regex=true 时 pattern 按正则解释。',
  ],
  examples: [{ path: '/tmp', pattern: 'ERROR', limit: 20, maxDepth: 3 }],
  notes: [
    '已知 root 且只需正文匹配时用本工具；要搜路径名、跨 home 扫盘或混合过滤时用 global_search。',
    '目录模式复用系统 globalSearch 的 content 搜索后端。',
  ],
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({ description: '要搜索的文件或目录路径。' })
    ),
    pattern: z.string().min(1).describe(
      parameterDescription({ description: '要匹配的文本或正则表达式。' })
    ),
    regex: z.boolean().optional().describe(
      parameterDescription({ description: '是否把 pattern 当作正则表达式。' })
    ),
    caseSensitive: z.boolean().optional().describe(
      parameterDescription({ description: '是否区分大小写。' })
    ),
    limit: requiredResultLimit(
      50,
      parameterDescription({ description: '最多返回的匹配条数。' })
    ),
    maxDepth: z
      .number()
      .int()
      .min(0)
      .max(16)
      .optional()
      .describe(
        parameterDescription({ description: '目录搜索时的最大递归深度。' })
      ),
    maxResultsPerFile: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe(
        parameterDescription({ description: '每个文件最多返回的匹配条数。' })
      ),
  }),
  permissions: ['fs:read'],
  capabilities: {
    effectKind: 'read',
    readScopes: ['any'],
    filesystem: { read: 'any', write: 'none' },
    canReadArbitrarySource: true,
    concurrency: 'safe',
    phaseHints: ['Discovery'],
    reason: 'atomic content search in the system workspace',
  },
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => executeAtomicGrep(input, ctx),
})

const atomicListDir = defineSystemTool<{
  path: string
  recursive?: boolean
  maxDepth?: number
  limit: number
}>({
  name: 'atomic_list_dir',
  role: 'inspect',
  summary: '列出系统路径下的文件和目录。',
  suitable: [
    '需要查看 /tmp、~/.config 等系统目录结构。',
    '需要在写入或读取前先确认目标路径是否存在。',
  ],
  forbidden: [
    '不要省略 limit 做开放式递归枚举。',
  ],
  usage: [
    '传 path 和 limit；recursive=true 时必须传 maxDepth。',
    '返回 entries 中的 path 为相对所列出根目录的路径。',
  ],
  examples: [{ path: '~/.config', recursive: true, maxDepth: 2, limit: 100 }],
  notes: ['只列出直接可见条目；不会进入符号链接目录做额外展开。'],
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({ description: '要列出的目录路径。' })
    ),
    recursive: z.boolean().optional().describe(
      parameterDescription({ description: '是否递归进入子目录。' })
    ),
    maxDepth: requiredNonNegativeMaxDepth(
      4,
      parameterDescription({ description: 'recursive=true 时的最大递归深度。' })
    ).optional(),
    limit: requiredResultLimit(
      200,
      parameterDescription({ description: '最多返回的条目数。' })
    ),
  }).superRefine(refineRecursiveTraversalInput),
  permissions: ['fs:read'],
  capabilities: {
    effectKind: 'read',
    readScopes: ['any'],
    filesystem: { read: 'any', write: 'none' },
    canReadArbitrarySource: true,
    concurrency: 'safe',
    phaseHints: ['Discovery'],
    reason: 'atomic directory listing in the system workspace',
  },
  isConcurrencySafe: () => true,
  execute: async (input) => executeAtomicListDir(input),
})

const atomicEdit = defineSystemTool<{
  path: string
  oldText: string
  newText: string
  expectedReplacements?: number
  maxFileBytes?: number
}>({
  name: 'atomic_edit',
  role: 'edit',
  summary: '对系统文本文件执行一次精确替换。',
  suitable: [
    '需要对系统工作区中的小型文本文件做一次精确替换。',
    '需要修改用户明确给出的绝对路径、~ 路径或临时文件片段。',
  ],
  forbidden: [
    '不要用于二进制文件、大文件或不确定命中次数的替换。',
  ],
  protocol: [
    '先用 atomic_read 有界读取确认 oldText、路径和上下文。',
    '默认 expectedReplacements=1；多处替换必须显式给出 expectedReplacements。',
  ],
  usage: [
    '传 path、oldText、newText；可传 expectedReplacements 和 maxFileBytes。',
  ],
  examples: [
    {
      path: '~/.config/tool/config.json',
      oldText: 'oldField',
      newText: 'newField',
      expectedReplacements: 1,
    },
  ],
  notes: ['默认 expectedReplacements=1；多处替换需要显式声明。'],
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({ description: '要编辑的文本文件路径。' })
    ),
    oldText: z.string().min(1).max(50_000).describe(
      parameterDescription({ description: '要精确匹配并替换的原文本。' })
    ),
    newText: z.string().max(100_000).describe(
      parameterDescription({ description: '替换后的文本；传空字符串可删除 oldText。' })
    ),
    expectedReplacements: z
      .number()
      .int()
      .positive()
      .max(100)
      .optional()
      .default(1)
      .describe(
        parameterDescription({ description: '期望替换次数；默认 1。' })
      ),
    maxFileBytes: z
      .number()
      .int()
      .positive()
      .max(2_000_000)
      .optional()
      .default(500_000)
      .describe(
        parameterDescription({ description: '允许编辑的最大文件字节数。' })
      ),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: {
    effectKind: 'write',
    readScopes: ['any'],
    writeScopes: ['any'],
    filesystem: { read: 'any', write: 'any' },
    canReadArbitrarySource: true,
    concurrency: 'unsafe',
    phaseHints: ['Mutate'],
    reason: 'atomic exact text replacement in the system workspace',
  },
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => executeAtomicEdit(input, ctx),
})

const atomicWrite = defineSystemTool<{
  path: string
  content: string
  overwrite?: boolean
  maxBytes?: number
}>({
  name: 'atomic_write',
  role: 'edit',
  summary: '写入或创建系统路径上的文本文件。',
  suitable: [
    '需要在系统工作区创建小型文本文件或配置文件。',
    '需要把命令输出或生成内容落盘到明确给出的系统路径。',
  ],
  forbidden: [
    '不要覆盖已有文件而不显式设置 overwrite=true。',
  ],
  usage: [
    '传 path 和 content；覆盖已有文件时必须传 overwrite=true。',
    '父目录不存在时会自动创建。',
  ],
  examples: [{ path: '/tmp/agent-note.txt', content: 'hello\n', overwrite: true }],
  notes: ['只接受文本内容；二进制写入不在本工具范围内。'],
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({ description: '目标文件路径。' })
    ),
    content: z.string().max(1_000_000).describe(
      parameterDescription({ description: '要写入的文本内容。' })
    ),
    overwrite: z.boolean().optional().describe(
      parameterDescription({
        description: '是否覆盖已有文件。',
        notes: ['默认 false；文件已存在且未传 true 时会拒绝写入。'],
      })
    ),
    maxBytes: z
      .number()
      .int()
      .positive()
      .max(2_000_000)
      .optional()
      .default(1_000_000)
      .describe(
        parameterDescription({ description: '允许写入的最大字节数。' })
      ),
  }),
  permissions: ['fs:write'],
  capabilities: {
    effectKind: 'write',
    writeScopes: ['any'],
    filesystem: { read: 'none', write: 'any' },
    concurrency: 'unsafe',
    phaseHints: ['Mutate'],
    reason: 'atomic text file write in the system workspace',
  },
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => executeAtomicWrite(input, ctx),
})

/** 系统级 Atomic 原子文件工具。 */
export const atomicTools = {
  atomic_read: atomicRead,
  atomic_grep: atomicGrep,
  atomic_list_dir: atomicListDir,
  atomic_edit: atomicEdit,
  atomic_write: atomicWrite,
}
