/**
 * 高级编辑工具集：多文件原子批量编辑、行号精确替换、智能插入、import 管理。
 *
 * 这些工具解决 edit_file 精确匹配太脆、一个失败取消整批的核心问题，
 * 让模型可以更可靠、更高效地完成复杂代码变更。
 */

import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { buildWorkspaceMutationSkippedResult, prepareWorkspaceMutation } from './CodingToolHelpers'

// ---------------------------------------------------------------------------
// 1. batch_edit — 多文件原子批量编辑（P1 修复：一次提交，全过才写入）
// ---------------------------------------------------------------------------

/**
 * 原子多文件批量编辑。支持三种编辑方式的混合提交：
 * - exact_text：精确文本替换（同 edit_file）
 * - replace_lines：行号范围替换（配合 read_file 行号定位，规避文本匹配困难）
 * - replace_text：文本替换（非精确，用于跨空白差异的场景）
 *
 * 先全量 dry-run 验证，全部通过才写入；任何一处失败只报错不写半成品。
 */
const batchEdit: VelaTool<{
  edits: Array<
    | { kind: 'exact_text'; path: string; oldText: string; newText: string }
    | { kind: 'replace_lines'; path: string; startLine: number; endLine: number; content: string }
    | { kind: 'replace_text'; path: string; search: string; replace: string; replaceAll?: boolean }
  >
  dryRun?: boolean
  cwd?: string
}> = {
  description:
    '多文件原子批量编辑——一次提交多个文件、多处修改，先全量 dry-run 验证，全部通过才写入。\n' +
    '失败时只报错不写任何文件，不产生半成品。\n' +
    '支持三种编辑方式混合提交：\n' +
    '• exact_text：精确文本替换（oldText 必须唯一匹配，同 edit_file 语义）\n' +
    '• replace_lines：按行号范围替换内容（先用 read_file 确认行号，再用此方式替换，完全规避文本匹配困难）\n' +
    '• replace_text：文本替换（replaceAll=true 可替换全部出现）\n' +
    '【exact_text kind 禁止使用场景：目标文件超过 300 行、文件内存在重复相似结构（如多个 setState/handler/message.open）、或内容刚被截断读取后——必须改用 replace_lines kind（先 read_file 确认行号）或 write_file overwrite，不要用 exact_text。】\n' +
    '典型场景：一轮涉及多个文件的重构，用此工具替代多次 edit_file，成功率更高、工具调用次数更少。',
  schema: z.object({
    edits: z
      .array(
        z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('exact_text'),
            path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
            oldText: z.string().min(1).describe('要替换的原始文本，必须在文件中唯一匹配'),
            newText: z.string().describe('替换后的文本，允许为空字符串以删除目标片段'),
          }),
          z.object({
            kind: z.literal('replace_lines'),
            path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
            startLine: z.number().int().min(1).describe('替换范围起始行（1-indexed，含）'),
            endLine: z.number().int().min(1).describe('替换范围结束行（1-indexed，含）'),
            content: z.string().describe('替换后的新内容（不含结尾换行）'),
          }),
          z.object({
            kind: z.literal('replace_text'),
            path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
            search: z.string().min(1).describe('要搜索的文本'),
            replace: z.string().describe('替换后的文本'),
            replaceAll: z.boolean().optional().default(false).describe('是否替换所有出现，默认只替换第一处'),
          }),
        ])
      )
      .min(1)
      .describe('编辑列表，支持 exact_text / replace_lines / replace_text 混合'),
    dryRun: z
      .boolean()
      .optional()
      .default(false)
      .describe('为 true 时只验证所有编辑能否匹配，不写文件；建议复杂重构前先 dryRun'),
    cwd: z.string().optional().describe('可选的工作目录；支持绝对路径或相对于当前工作区'),
  }),
  permissions: ['fs:read', 'fs:write'],
  async execute(input, ctx) {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: '批量编辑文件',
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const runAction = async () => {
      const result = await ctx.workspace.applyEdits({
        edits: input.edits.map((edit) => {
          if (edit.kind === 'exact_text') {
            return { kind: 'exact_text' as const, path: edit.path, oldText: edit.oldText, newText: edit.newText }
          } else if (edit.kind === 'replace_lines') {
            return { kind: 'replace_lines' as const, path: edit.path, startLine: edit.startLine, endLine: edit.endLine, content: edit.content }
          } else {
            return { kind: 'replace_text' as const, path: edit.path, search: edit.search, replace: edit.replace, replaceAll: edit.replaceAll }
          }
        }),
        dryRun: input.dryRun,
      })

      return {
        dryRun: result.dryRun,
        editCount: result.editCount,
        changedFiles: result.changedFiles,
        files: result.files.map((f) => ({
          path: f.path,
          changed: f.changed,
          edits: f.edits,
        })),
        fileChanges: result.files.flatMap((f) => (f.change ? [f.change] : [])),
        message: result.dryRun
          ? `dry-run: ${result.editCount} 处编辑验证通过，影响 ${result.changedFiles} 个文件`
          : `已完成 ${result.editCount} 处编辑，修改 ${result.changedFiles} 个文件`,
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// 2. replace_lines — 行号范围替换（配合 read_file 行号定位）
// ---------------------------------------------------------------------------

/**
 * 按行号范围替换文件内容。
 * 先用 read_file 获得准确行号，再用此工具替换，完全规避精确文本匹配的失败场景。
 */
const replaceLines: VelaTool<{
  path: string
  startLine: number
  endLine: number
  content: string
  dryRun?: boolean
  cwd?: string
}> = {
  description:
    '按行号范围替换文件内容——先用 read_file 确认 startLine/endLine，再用此工具替换，完全规避精确文本匹配困难。\n' +
    '比 edit_file 更可靠：不依赖文本匹配，只依赖行号位置。\n' +
    '适合替换一个完整函数体、类定义块、或任意已知行号范围的代码段。\n' +
    'dryRun=true 只验证行号合法性，不写文件。',
  schema: z.object({
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    startLine: z.number().int().min(1).describe('替换起始行（1-indexed，含）'),
    endLine: z.number().int().min(1).describe('替换结束行（1-indexed，含）'),
    content: z.string().describe('用于替换该行号范围的新内容'),
    dryRun: z.boolean().optional().default(false).describe('为 true 时只验证，不写文件'),
    cwd: z.string().optional().describe('可选的工作目录'),
  }),
  permissions: ['fs:read', 'fs:write'],
  async execute(input, ctx) {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: '行号范围替换',
      targetPath: input.path,
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const runAction = async () => {
      const result = await ctx.workspace.replaceLines({
        path: input.path,
        startLine: input.startLine,
        endLine: input.endLine,
        content: input.content,
        dryRun: input.dryRun,
      })
      return {
        changed: result.changed,
        dryRun: result.dryRun,
        startLine: result.startLine,
        endLine: result.endLine,
        path: result.path,
        fileChanges: result.change ? [result.change] : [],
        message: result.dryRun
          ? `dry-run: 行 ${result.startLine}-${result.endLine} 合法，可替换`
          : `已替换 ${result.path} 第 ${result.startLine}-${result.endLine} 行`,
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// 3. insert_code_at — 在语义位置插入代码
// ---------------------------------------------------------------------------

type InsertPosition =
  | 'after_imports'   // 在所有 import 语句后
  | 'before_exports'  // 在第一个 export 之前
  | 'file_start'      // 文件最开头
  | 'file_end'        // 文件末尾
  | 'after_line'      // 指定行后插入

const insertCodeAt: VelaTool<{
  path: string
  code: string
  position: InsertPosition
  afterLine?: number
  dryRun?: boolean
  cwd?: string
}> = {
  description:
    '在文件的语义位置插入代码，无需精确定位 oldText。\n' +
    'position 取值：\n' +
    '• after_imports：在最后一条 import/require 语句后插入（适合新增 import 后的代码）\n' +
    '• before_exports：在第一个 export 关键字前插入（适合插入实现代码）\n' +
    '• file_start：文件最开头（适合加 shebang、文件注释）\n' +
    '• file_end：文件末尾（适合追加导出）\n' +
    '• after_line：在 afterLine 指定的行后插入\n' +
    '适合在重构中精确插入不与现有代码重叠的新代码块。',
  schema: z.object({
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    code: z.string().min(1).describe('要插入的代码（会自动确保前后有空行分隔）'),
    position: z
      .enum(['after_imports', 'before_exports', 'file_start', 'file_end', 'after_line'])
      .describe('插入位置语义'),
    afterLine: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('position=after_line 时必填，指定在哪行之后插入'),
    dryRun: z.boolean().optional().default(false).describe('为 true 时只返回将要插入的行号，不写文件'),
    cwd: z.string().optional().describe('可选的工作目录'),
  }),
  permissions: ['fs:read', 'fs:write'],
  async execute(input, ctx) {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: '在语义位置插入代码',
      targetPath: input.path,
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const runAction = async () => {
      const readResult = await ctx.workspace.readFile(input.path, undefined, undefined, 200_000)
      if (readResult.truncated) {
        return {
          error: `文件 "${input.path}" 超过 200000 字符读取上限，请拆分后重试。`,
        }
      }

      const lines = readResult.content.split('\n')
      let insertAfterLine: number // 0-indexed，在此行之后插入

      switch (input.position) {
        case 'file_start': {
          insertAfterLine = -1 // 插到最前面
          break
        }
        case 'file_end': {
          insertAfterLine = lines.length - 1
          break
        }
        case 'after_line': {
          if (input.afterLine == null) {
            return { error: 'position=after_line 时必须提供 afterLine 参数' }
          }
          insertAfterLine = input.afterLine - 1
          break
        }
        case 'after_imports': {
          // 找最后一条 import/require 行
          let lastImportLine = -1
          for (let i = 0; i < lines.length; i++) {
            const trimmed = lines[i].trimStart()
            if (
              trimmed.startsWith('import ') ||
              trimmed.startsWith('import{') ||
              trimmed.startsWith("import '") ||
              trimmed.startsWith('import "') ||
              /^(?:const|let|var)\s+\w+\s*=\s*require\s*\(/.test(trimmed)
            ) {
              lastImportLine = i
            }
          }
          insertAfterLine = lastImportLine >= 0 ? lastImportLine : -1
          break
        }
        case 'before_exports': {
          // 找第一个 export 关键字行
          let firstExportLine = -1
          for (let i = 0; i < lines.length; i++) {
            const trimmed = lines[i].trimStart()
            if (trimmed.startsWith('export ') || trimmed.startsWith('export{') || trimmed === 'export') {
              firstExportLine = i
              break
            }
          }
          insertAfterLine = firstExportLine > 0 ? firstExportLine - 1 : lines.length - 1
          break
        }
      }

      // 构建插入内容（确保空行分隔）
      const codeLines = input.code.split('\n')
      const insertLines = ['', ...codeLines, '']

      const targetLine1 = insertAfterLine + 1 // 1-indexed
      const previewLine = targetLine1 + 1

      if (input.dryRun) {
        return {
          dryRun: true,
          willInsertAfterLine: targetLine1,
          insertLineCount: codeLines.length,
          message: `dry-run: 将在第 ${targetLine1} 行后插入 ${codeLines.length} 行代码（空行分隔）`,
        }
      }

      // 用 replaceLines 在目标行后插入（替换该行为该行+新内容）
      let insertChange = null
      if (insertAfterLine < 0) {
        // 插到最前面：把第一行替换为 新内容 + 原第一行
        const newFirstContent = [...codeLines, '', lines[0]].join('\n')
        const r = await ctx.workspace.replaceLines({
          path: input.path,
          startLine: 1,
          endLine: 1,
          content: newFirstContent,
        })
        insertChange = r.change ?? null
      } else {
        const targetContent = [lines[insertAfterLine], ...insertLines].join('\n')
        const r = await ctx.workspace.replaceLines({
          path: input.path,
          startLine: insertAfterLine + 1,
          endLine: insertAfterLine + 1,
          content: targetContent,
        })
        insertChange = r.change ?? null
      }

      return {
        changed: true,
        path: input.path,
        insertedAfterLine: targetLine1,
        insertedLines: codeLines.length,
        fileChanges: insertChange ? [insertChange] : [],
        message: `已在 ${input.path} 第 ${targetLine1} 行后插入 ${codeLines.length} 行代码`,
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// 4. add_import — 智能插入 import，自动去重合并
// ---------------------------------------------------------------------------

const addImport: VelaTool<{
  path: string
  moduleSpecifier: string
  namedImports?: string[]
  defaultImport?: string
  namespaceImport?: string
  sideEffectOnly?: boolean
  dryRun?: boolean
  cwd?: string
}> = {
  description:
    '在文件中智能插入 import 语句。\n' +
    '功能：\n' +
    '• 自动检测文件中是否已存在同 moduleSpecifier 的 import，如存在则合并 namedImports，不产生重复导入\n' +
    '• 新 import 插到现有 import 块末尾，保持导入顺序\n' +
    '• 支持 named import（{ Foo, Bar }）、default import、namespace import（* as ns）、side-effect import（import "..."）\n' +
    '典型场景：重构时向多个文件批量补充缺失的 import，比手动 edit_file 更安全且不怕重复。',
  schema: z.object({
    path: z.string().min(1).describe('目标文件路径，相对于工作区根目录'),
    moduleSpecifier: z.string().min(1).describe("import 的模块路径，如 'react'、'../utils'"),
    namedImports: z
      .array(z.string().min(1))
      .optional()
      .describe("named 导入列表，如 ['useState', 'useEffect']"),
    defaultImport: z.string().optional().describe("default 导入名，如 'React'"),
    namespaceImport: z.string().optional().describe("namespace 导入名，如 'path'（生成 import * as path）"),
    sideEffectOnly: z
      .boolean()
      .optional()
      .default(false)
      .describe("是否仅副作用导入（生成 import 'xxx'），默认 false"),
    dryRun: z.boolean().optional().default(false).describe('为 true 时返回将插入/合并的语句，不写文件'),
    cwd: z.string().optional().describe('可选的工作目录'),
  }),
  permissions: ['fs:read', 'fs:write'],
  async execute(input, ctx) {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: '添加 import 语句',
      targetPath: input.path,
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const runAction = async () => {
      const readResult = await ctx.workspace.readFile(input.path, undefined, undefined, 200_000)
      if (readResult.truncated) {
        return { error: `文件 "${input.path}" 超过读取上限，无法安全操作` }
      }

      const lines = readResult.content.split('\n')
      const spec = input.moduleSpecifier

      // 查找已有的同模块 import 行（支持单引号和双引号）
      const existingImportIdx = lines.findIndex((l) => {
        const trimmed = l.trim()
        return (
          (trimmed.startsWith('import ') || trimmed.startsWith('import{')) &&
          (trimmed.includes(`'${spec}'`) || trimmed.includes(`"${spec}"`))
        )
      })

      if (existingImportIdx >= 0 && input.namedImports && input.namedImports.length > 0) {
        // 合并 named imports
        const existingLine = lines[existingImportIdx]
        const namedMatch = existingLine.match(/\{([^}]*)\}/)
        if (namedMatch) {
          const existingNamed = namedMatch[1]
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
          const toAdd = input.namedImports.filter((n) => !existingNamed.includes(n))
          if (toAdd.length === 0) {
            return {
              changed: false,
              message: `${input.path}: import { ${input.namedImports.join(', ')} } from '${spec}' 已存在，无需变更`,
            }
          }
          const allNamed = [...existingNamed, ...toAdd]
          const newLine = existingLine.replace(/\{[^}]*\}/, `{ ${allNamed.join(', ')} }`)

          if (input.dryRun) {
            return { dryRun: true, action: 'merge', originalLine: existingLine, newLine, message: `将合并 named imports` }
          }

          const mergeResult = await ctx.workspace.replaceLines({
            path: input.path,
            startLine: existingImportIdx + 1,
            endLine: existingImportIdx + 1,
            content: newLine,
          })
          return { changed: true, action: 'merge', newLine, path: input.path, fileChanges: mergeResult.change ? [mergeResult.change] : [] }
        }
      }

      if (existingImportIdx >= 0 && (!input.namedImports || input.namedImports.length === 0)) {
        return {
          changed: false,
          message: `${input.path}: import from '${spec}' 已存在，无需变更`,
        }
      }

      // 构建新 import 语句
      let importStatement: string
      if (input.sideEffectOnly) {
        importStatement = `import '${spec}'`
      } else if (input.namespaceImport) {
        importStatement = `import * as ${input.namespaceImport} from '${spec}'`
      } else {
        const parts: string[] = []
        if (input.defaultImport) parts.push(input.defaultImport)
        if (input.namedImports && input.namedImports.length > 0) {
          parts.push(`{ ${input.namedImports.join(', ')} }`)
        }
        if (parts.length === 0) {
          return { error: '必须提供 namedImports、defaultImport、namespaceImport 或 sideEffectOnly=true 之一' }
        }
        importStatement = `import ${parts.join(', ')} from '${spec}'`
      }

      if (input.dryRun) {
        return { dryRun: true, action: 'insert', importStatement, message: `将在 import 块末尾插入: ${importStatement}` }
      }

      // 找最后一条 import 行的位置，插入到其后
      let lastImportLine = -1
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trimStart()
        if (
          trimmed.startsWith('import ') ||
          trimmed.startsWith('import{') ||
          trimmed.startsWith("import '") ||
          trimmed.startsWith('import "')
        ) {
          lastImportLine = i
        }
      }

      const insertAfter = lastImportLine >= 0 ? lastImportLine : -1
      if (insertAfter < 0) {
        // 无现有 import，插到文件开头
        const newContent = [importStatement, '', ...lines].join('\n')
        const writeResult = await ctx.workspace.writeFile(input.path, newContent, { overwrite: true })
        return { changed: true, action: 'insert', importStatement, path: input.path, fileChanges: writeResult.change ? [writeResult.change] : [] }
      } else {
        const targetContent = [lines[insertAfter], importStatement].join('\n')
        const replaceResult = await ctx.workspace.replaceLines({
          path: input.path,
          startLine: insertAfter + 1,
          endLine: insertAfter + 1,
          content: targetContent,
        })
        return { changed: true, action: 'insert', importStatement, path: input.path, fileChanges: replaceResult.change ? [replaceResult.change] : [] }
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

export const codingAdvancedEditTools = {
  batch_edit: batchEdit,
  replace_lines: replaceLines,
  insert_code_at: insertCodeAt,
  add_import: addImport,
}
