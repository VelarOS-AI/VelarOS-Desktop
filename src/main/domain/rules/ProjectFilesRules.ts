import { relative, sep } from 'node:path'

import { IpcChannel, type IpcRequestChannel, type ProjectGitFileStatusEntry } from '@velaros/ipc'
import { z } from 'zod'

import { RequiredStringSchema, single, withSession } from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'

/** 项目侧栏的上限：列目录与搜索的条数、预览的字符与字节、读 Git 状态的时限。 */
export const ProjectFileLimits = {
  directoryEntries: { default: 1_000, max: 5_000 },
  /** 一层不多于这么多条时才逐个看子目录里有没有可见条目，多了一律当作有。 */
  childProbeEntries: 128,
  previewChars: { default: 300_000, max: 1_500_000 },
  /** 预览读取的字节上限，更大的文件不预览。 */
  previewBytes: 16 * 1024 * 1024,
  searchResults: { default: 60, max: 500 },
  gitStatusTimeoutMs: 10_000,
} as const

/** git 找不到仓库时的退出码；启动失败、超时这类失败没有退出码。 */
export const GitNotRepositoryExitCode = 128

/** 请求里的条数收进 [1, max]；没给或不是有限数时用默认值。 */
export function clampProjectFileLimit(
  value: LooseOptional<number>,
  limit: { readonly default: number; readonly max: number }
): number {
  if (!value || !Number.isFinite(value)) return limit.default
  return Math.min(limit.max, Math.max(1, Math.round(value)))
}

/** 界面上的项目相对路径：根本身是 `.`，分隔符一律是 `/`。 */
export function toProjectRelativePath(root: string, absolutePath: string): string {
  const path = relative(root, absolutePath)
  return path ? path.split(sep).join('/') : '.'
}

/** 目录在前，同类按名排。 */
export function compareProjectEntries(
  leftIsDirectory: boolean,
  leftName: string,
  rightIsDirectory: boolean,
  rightName: string
): number {
  if (leftIsDirectory !== rightIsDirectory) return leftIsDirectory ? -1 : 1
  return leftName.localeCompare(rightName)
}

/** 读不了的条目：断掉或绕成环的符号链接、没有权限、途中被删或换成了文件。列目录时跳过，别的错误照抛。 */
const UnreadableEntryErrorCodes: ReadonlySet<string> = new Set([
  'ENOENT',
  'ENOTDIR',
  'ELOOP',
  'EACCES',
  'EPERM',
])

export function isUnreadableProjectEntry(error: unknown): boolean {
  return (
    error instanceof Error &&
    UnreadableEntryErrorCodes.has((error as NodeJS.ErrnoException).code ?? '')
  )
}

/** 版本库内部不列；隐藏项只在请求要时列。 */
export function isListedProjectEntry(name: string, includeHidden: boolean): boolean {
  return name !== '.git' && (includeHidden || !name.startsWith('.'))
}

/** `git status --porcelain=v1 -z` 的一条记录：暂存区与工作区两个状态字符、一个空格、路径。 */
const GitStatusRecordPattern = /^([ MTADRCU?!])([ MTADRCU?!]) (.+)$/su

/**
 * 把 `git status --porcelain=v1 -z --no-renames` 的输出折成相对项目根的条目。git 给的路径相对仓库根，
 * `prefix` 是项目根在仓库里的前缀（`git rev-parse --show-prefix`），不在它下面的不要；形状不对的记录
 * （输出被截断时的半条）跳过。
 */
export function parseProjectGitStatus(output: string, prefix: string): ProjectGitFileStatusEntry[] {
  return output.split('\0').flatMap((record) => {
    const match = GitStatusRecordPattern.exec(record)
    if (!match) return []
    const [, indexStatus, workTreeStatus, path] = match
    return path.startsWith(prefix)
      ? [{ path: path.slice(prefix.length), indexStatus, workTreeStatus }]
      : []
  })
}

const OptionalLimitSchema = z.number().finite().optional()

const ProjectSearchShape = {
  projectRoot: RequiredStringSchema,
  query: RequiredStringSchema,
  path: z.string().optional(),
  includeHidden: z.boolean().optional(),
  limit: OptionalLimitSchema,
  maxDepth: OptionalLimitSchema,
}

export const ProjectFilesIpcRequestArgSchemas = {
  [IpcChannel.Project_WriteFile]: single(
    withSession({
      projectRoot: RequiredStringSchema,
      path: RequiredStringSchema,
      content: z.string().max(ProjectFileLimits.previewChars.max),
      expectedRevision: z.string().regex(/^[a-f0-9]{64}$/u),
    })
  ),
  [IpcChannel.Project_SetFileWatch]: single(
    withSession({
      projectRoot: RequiredStringSchema,
      subscriptionId: z.string().uuid(),
      enabled: z.boolean(),
    })
  ),
  [IpcChannel.Project_ListDirectory]: single(
    withSession({
      projectRoot: RequiredStringSchema,
      path: z.string().optional(),
      includeHidden: z.boolean().optional(),
      limit: OptionalLimitSchema,
    })
  ),
  [IpcChannel.Project_ReadFile]: single(
    withSession({
      projectRoot: RequiredStringSchema,
      path: RequiredStringSchema,
      maxChars: OptionalLimitSchema,
    })
  ),
  [IpcChannel.Project_SearchEntries]: single(withSession(ProjectSearchShape)),
  [IpcChannel.Project_SearchContent]: single(
    withSession({ ...ProjectSearchShape, maxResultsPerFile: OptionalLimitSchema })
  ),
  [IpcChannel.Project_GetGitStatus]: single(withSession({ projectRoot: RequiredStringSchema })),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
