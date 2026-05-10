import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import {
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './CodingToolHelpers'

/** 写入新文件或整体覆盖文件。 */
const writeFile: VelaTool<{
  cwd?: string
  path: string
  content: string
  overwrite?: boolean
}> = {
  description:
    '在工作区写入文本文件，并在需要时创建父目录。' +
    '默认只创建新文件；整体覆盖已有文件须传 overwrite=true。' +
    '小范围修改优先用 edit_file（多段精确替换，按原文件定位）；' +
    '修改已有函数/类时优先用 edit_symbol（按符号名替换，不用重写整个文件）；' +
    '本工具适合写全新文件或需要整体重建内容的场景。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    content: z.string().describe('要写入的完整文件内容'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许整体覆盖'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, path, content, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 所有非 dryRun 写操作都先走工作区授权，防止写到未授权目录。
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: overwrite === true ? '覆盖写入文件' : '写入文件',
      targetPath: path,
    })
    if (denied) {
      return buildWorkspaceMutationSkippedResult(denied)
    }

    // overwrite 默认 false，由 workspace.writeFile 负责检查目标是否已存在。
    const result = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.writeFile(path, content, { overwrite: overwrite === true })
    )
    return {
      ...result,
      fileChanges: result.change ? [result.change] : [],
    }
  },
}

/** edit_file 中单个精确替换块的 schema。 */
const editFileEditSchema = z.object({
  oldText: z
    .string()
    .min(1)
    .describe('要替换的原始文本，必须在原文件中唯一匹配，包含必要的空白和换行'),
  newText: z.string().describe('替换后的文本；允许为空字符串，用于删除目标片段'),
})

/** 对同一个文件执行多段精确文本替换。 */
const editFile: VelaTool<{
  cwd?: string
  path: string
  edits: Array<{ oldText: string; newText: string }>
  dryRun?: boolean
}> = {
  description:
    '【禁止使用场景：文件超过 300 行、文件内存在重复相似结构（如多个 setState/await/message.open）、或刚用截断读取获得文件内容后——必须改用 edit_symbol（改函数/类）、replace_lines（已知行号）或 write_file overwrite（整体重建）。】' +
    '对单个已有文件执行一组精确文本替换。' +
    '每个 edits[].oldText 都会先在原文件中定位，而不是在前一个编辑后的内容里继续匹配；' +
    '所有 oldText 必须唯一且不能互相重叠，多个相邻或嵌套改动应合并为一个编辑块。' +
    '适合一次修改同一文件中的多个小片段；修改完整函数/类仍优先用 edit_symbol。' +
    '可传 dryRun=true 先验证匹配和变更预览，不写入文件。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    edits: z
      .array(editFileEditSchema)
      .min(1)
      .max(50)
      .describe('同一文件内的一组精确替换；每个 oldText 都基于原文件匹配，不能重叠或重复'),
    dryRun: z.boolean().optional().describe('是否只验证替换并返回预期修改，不实际写入文件'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, path, edits, dryRun }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // dryRun 只做匹配验证和预览，不需要申请写授权。
    if (dryRun !== true) {
      const denied = await prepareWorkspaceMutation(ctx, {
        cwd,
        operation: '精确替换文件内容',
        targetPath: path,
      })
      if (denied) {
        return buildWorkspaceMutationSkippedResult(denied)
      }
    }

    // applyEdits 中每个 oldText 都基于原文件定位，workspace 层会检查唯一性和重叠。
    const result = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.applyEdits({
        dryRun,
        edits: edits.map((edit) => ({
          kind: 'exact_text' as const,
          path,
          oldText: edit.oldText,
          newText: edit.newText,
        })),
      })
    )
    const file = result.files[0]

    // 返回单文件摘要，同时保留 files 方便查看详细替换记录。
    return {
      path: file?.path ?? path,
      bytes: file?.bytes ?? 0,
      changed: file?.changed ?? false,
      dryRun: result.dryRun,
      editCount: result.editCount,
      changedFiles: result.changedFiles,
      replacements: file?.replacements ?? 0,
      files: result.files,
      change: file?.change ?? null,
      fileChanges: result.files.flatMap((f) => (f.change ? [f.change] : [])),
    }
  },
}

/** 删除工作区文件。 */
const deleteFile: VelaTool<{
  cwd?: string
  path: string
}> = {
  description: '从工作区删除文件。' + '在重构过程中移除废弃文件时使用它。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
  }),
  permissions: ['fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, path }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 删除是不可逆写操作，必须先经过工作区授权。
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: '删除文件',
      targetPath: path,
    })
    if (denied) {
      return buildWorkspaceMutationSkippedResult(denied)
    }

    // 删除前检查是否有 importer，有则附带警告但不阻止操作。
    const importers = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.findImporters({ targetPath: path, limit: 10 })
    ).catch(() => [])

    const result = await runWithDirectory(ctx, cwd, () => ctx.workspace.deleteFile(path))
    return {
      ...result,
      importerWarning:
        importers.length > 0
          ? `注意：删除前发现 ${importers.length} 个文件 import 了该模块，可能产生编译错误：${importers.slice(0, 5).map((i) => i.path).join(', ')}`
          : null,
    }
  },
}

/** 移动或重命名文件。 */
const moveFile: VelaTool<{
  cwd?: string
  fromPath: string
  toPath: string
  overwrite?: boolean
}> = {
  description: '在工作区内移动或重命名文件。' + '在重构中进行文件改名或路径调整时使用它。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    fromPath: z.string().min(1).describe('当前文件路径，相对于工作区根目录'),
    toPath: z.string().min(1).describe('目标文件路径，相对于工作区根目录'),
    overwrite: z.boolean().optional().describe('目标已存在时是否覆盖'),
  }),
  permissions: ['fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, fromPath, toPath, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 同时把源和目标写进 targetPath，方便授权弹窗/日志解释操作意图。
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: overwrite === true ? '移动或覆盖文件' : '移动文件',
      targetPath: `${fromPath} -> ${toPath}`,
    })
    if (denied) {
      return buildWorkspaceMutationSkippedResult(denied)
    }

    // overwrite 透传给 workspace 层，默认不覆盖已有目标。
    return runWithDirectory(ctx, cwd, () => ctx.workspace.moveFile(fromPath, toPath, overwrite))
  },
}

/** 应用 Codex 风格 patch。 */
const applyPatch: VelaTool<{
  cwd?: string
  patch: string
  dryRun?: boolean
}> = {
  description:
    '对工作区应用 Codex 风格补丁文档。' +
    '依赖精确上下文匹配，多轮编辑后行号漂移时容易失败；' +
    '修改已有函数/类优先用 edit_symbol（按符号名替换，零漂移）；' +
    '同一文件多个小片段替换优先用 edit_file（按原文件统一定位）；' +
    '小片段替换优先用 fuzzy_patch（模糊匹配，容错空白差异）；' +
    '本工具适合一次性新建/删除文件或跨文件批量变更。' +
    'patch 以 "*** Begin Patch" 开始、"*** End Patch" 结束；' +
    'Update hunk 用 "@@" 开头，空格=上下文，- =删除，+ =新增。' +
    '可传 dryRun=true 先验证，不写入文件。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    patch: z
      .string()
      .min(1)
      .describe(
        'Codex 风格补丁文本。支持 Add File、Delete File、Update File、Move to 和 @@ hunk。'
      ),
    dryRun: z.boolean().optional().describe('是否只验证补丁并返回预期修改，不实际写入文件'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, patch, dryRun }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // dryRun 只解析和预览 patch，不写文件，不需要授权。
    if (dryRun !== true) {
      const denied = await prepareWorkspaceMutation(ctx, {
        cwd,
        operation: '应用补丁',
        targetPath: 'patch document',
      })
      if (denied) {
        return buildWorkspaceMutationSkippedResult(denied)
      }
    }

    // workspace.applyPatch 负责解析 Add/Delete/Update/Move hunk 和冲突校验。
    const result = await runWithDirectory(ctx, cwd, () => ctx.workspace.applyPatch(patch, { dryRun }))
    return {
      ...result,
      fileChanges: (result.files ?? []).flatMap((f) => (f.change ? [f.change] : [])),
    }
  },
}

/** 工作区修改类工具出口。 */
const codingEditTools = {
  write_file: writeFile,
  edit_file: editFile,
  delete_file: deleteFile,
  move_file: moveFile,
  apply_patch: applyPatch,
}

export { codingEditTools }
