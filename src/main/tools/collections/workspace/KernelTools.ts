/**
 * WorkspaceKernelTools。
 *
 * 这里把 @velaros/workspace 内核能力包装成 VelaTool，替代旧的 CodingEditTools /
 * CodingAdvancedEditTools / FuzzyPatchTools / CodeSymbolTools，统一走内核事务模型。
 *
 * 内核事务编辑流程：
 *   1. 准备编辑 —— 暂存操作、生成 diff，不写盘
 *   2. 校验 ——（可选）对事务暂存内容运行校验器
 *   3. 应用编辑 —— 通过 revision 与锁检查后写入
 *   4. 一步提交 —— 准备、校验，通过后应用
 *   5. 回滚 —— 撤销已应用的事务
 *
 * 本模块面向模型的工具描述和 schema `.describe()` 文案统一使用中文。
 */
import { z } from 'zod'

import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import {
  isArray,
  isFalse,
  isNonBlankString,
  isNumber,
  isPlainObject,
  isString,
} from '@velaros/core/typeGuards'
import type { ToolCapabilitySchema } from '@velaros/core/types'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineRecursiveTraversalInput,
  requiredResultLimit,
  ToolInputBoundMessages,
} from '@velaros/core/utils/ToolInputBounds'
import { optionalWhenLazy } from '@velaros/core/utils/optionalWhen'
import type {
  ApplyResult,
  BatchInput,
  BuildEvidencePackInput,
  Diagnostic,
  FixResult,
  PreparedTransaction,
  ValidateInput,
  ValidationResult,
  WorkspaceKernel,
} from '@velaros/workspace'
import { toErrorObject, WorkspaceError } from '@velaros/workspace'
import { withApprovalContext } from '@velaros/workspace/velaros'

import {
  renderParameterDescription as parameterDescription,
  renderToolDescription,
  type StructuredToolDescriptionSpec,
  structureToolDescriptionForModel,
} from '../../ToolDescription'

import {
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './Helpers'
import { codingToolHelper } from './Tool'
import { attachSystemToolSuggestion } from './ToolRequirements'
import type { VelaTool } from './Types'

export const wsTool = WorkspaceKernelToolNames

export type CategorizedToolDescriptionSpec = Parameters<typeof structureToolDescriptionForModel>[0]

export function toolDescription(
  spec: StructuredToolDescriptionSpec | CategorizedToolDescriptionSpec
): string {
  return isString((spec as Partial<CategorizedToolDescriptionSpec>).categoryId)
    ? structureToolDescriptionForModel(spec as CategorizedToolDescriptionSpec)
    : renderToolDescription(spec)
}

export const workspaceCwdDescription = parameterDescription({
  description: '当前工作区内的执行目录。',
  usage: ['传相对工作区根目录的子目录；只有指向其它项目时才进入或切换目标工作区。'],
})

export const BASE_REVISION_MISMATCH_AGENT_HINT =
  ' 提示：请重新通过「读文件」能力获取内容并限定 range/maxBytes 等上界，再基于本次返回的 snapshot.revision 准备新的编辑事务（勿沿用过期 revision）。'

export function augmentRevisionMismatchMessage(error: any): void {
  if (!(error instanceof WorkspaceError) || error.reason !== 'BASE_REVISION_MISMATCH') {
    return
  }
  error.message = `${error.message}${BASE_REVISION_MISMATCH_AGENT_HINT}`
  error.suggestedNextAction ??=
    '请重新读取受影响路径，并用最新的 baseRevision 重建编辑事务准备步骤。'
}

export const PREPARE_EDIT_TEXT_SNAPSHOT_HINT_ZH = ` 说明：若缺少文本快照，多为路径/targetId 未解析到可读文件，或对话里上一份「读文件」已被历史消毒替换为 stale:true 占位；请先 ${wsTool.read}（带界）取得正文与 revision，再调用本工具。`

export const MODEL_PREFLIGHT_CONFIRM_FIELD = 'confirmRisk'

export type ModelPreflightSeverity = 'notice' | 'caution' | 'danger'

export interface ModelPreflightAdvisory {
  code: string
  severity: ModelPreflightSeverity
  message: string
  paths?: string[]
  suggestions?: string[]
}

export function buildModelPreflightResult(action: string, advisories: ModelPreflightAdvisory[]) {
  return {
    status: 'needs_model_confirmation' as const,
    action,
    blocked: true,
    confirmField: MODEL_PREFLIGHT_CONFIRM_FIELD,
    message:
      '本次调用命中工作区风险预检。工具尚未执行；模型可以修改参数后重试，或在确认必要性后带 confirmRisk:true 强制执行。',
    advisories,
    nextActions: [
      '若风险来自未排除目录，请补充 excludePresets 或 exclude 后重试。',
      '若风险来自编辑目标或操作类型，请先审阅原因、缩小范围或重新定位目标。',
      `若确认必须执行，请用相同参数加 ${MODEL_PREFLIGHT_CONFIRM_FIELD}:true 重试。`,
    ],
  }
}

export function uniqueValues(values: Array<LooseOptional<string>>): string[] {
  return [
    ...new Set(
      values.filter((value): value is string => !!value?.trim()).map((value) => value.trim())
    ),
  ]
}

export const WorkspaceRiskyPathPatterns = [
  {
    id: 'vcs',
    label: '版本控制目录',
    pattern: /^\.git(?:\/|$)/,
    excludeHints: ['vcs', '.git/**'],
  },
  {
    id: 'dependencies',
    label: '依赖目录',
    pattern: /^(node_modules|\.pnpm|\.yarn|bower_components)(?:\/|$)/,
    excludeHints: ['dependencies', 'node_modules/**'],
  },
  {
    id: 'build-output',
    label: '构建产物目录',
    pattern: /^(dist|build|out|\.next|\.nuxt|\.vite)(?:\/|$)/,
    excludeHints: ['build-output', 'dist/**'],
  },
  {
    id: 'test-artifacts',
    label: '测试产物目录',
    pattern: /^(coverage|test-results|playwright-report|\.nyc_output)(?:\/|$)/,
    excludeHints: ['test-artifacts', 'coverage/**'],
  },
  {
    id: 'sensitive',
    label: '敏感配置或 secrets 路径',
    pattern: /(^\.env(?:\.|$)|(^|\/)secrets\/)/,
    excludeHints: ['.env', '.env.*', '**/secrets/**'],
  },
] as const

export function normalizeToolPath(pathValue: LooseOptional<string>): string {
  return pathValue?.trim().replace(/\\/g, '/').replace(/^\.\//, '') ?? ''
}

export function riskyPathAdvisories(
  paths: Array<LooseOptional<string>>,
  description: string
): ModelPreflightAdvisory[] {
  const normalizedPaths = uniqueValues(paths.map(normalizeToolPath))
  return WorkspaceRiskyPathPatterns.flatMap((rule) => {
    const matches = normalizedPaths.filter((pathValue) => rule.pattern.test(pathValue))
    return matches.isEmpty
      ? []
      : [
          {
            code: `workspace-risk-path:${rule.id}`,
            severity: rule.id === 'sensitive' || rule.id === 'vcs' ? 'danger' : 'caution',
            message: `${description} 涉及${rule.label}，请确认这是任务所需，而不是范围过宽或未排除目录导致。`,
            paths: matches,
            suggestions: [
              `若非必要，请排除：${rule.excludeHints.join(' / ')}`,
              `若必要，请带 ${MODEL_PREFLIGHT_CONFIRM_FIELD}:true 重试。`,
            ],
          } satisfies ModelPreflightAdvisory,
        ]
  })
}

export const WorkspaceInspectEvidenceProtocol = [
  `按 ${wsTool.listFiles}/${wsTool.search} -> ${wsTool.stat}/${wsTool.read}(bounded) -> ${wsTool.resolveTarget} -> ${wsTool.buildEvidence} 渐进执行；不要跳到整文件读取。`,
  `${wsTool.listFiles}/${wsTool.search} 只负责定位候选；${wsTool.stat} 只取轻量 metadata；${wsTool.read} 必须有 range/maxBytes/maxChars 上界。`,
  `${wsTool.resolveTarget} 把目标变成带 revision 的 targetId；${wsTool.buildEvidence} 负责目标附近上下文、revision、citation 与 EvidencePack。`,
  '证据不足、低置信或互相矛盾时，改写 query、收窄 filter、读取邻近 bounded range 后再回答或编辑。',
] as const

export const WorkspaceReadCapability = {
  effectKind: 'read',
  readScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'none' },
  workspace: {
    requiresActiveProject: true,
    requiresWorkspaceSwitchForExternalCwd: true,
    mutation: 'none',
    arbitraryRead: true,
  },
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay'],
  reason: 'workspace inspection',
} satisfies ToolCapabilitySchema

export const WorkspaceTransactionPrepareCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    requiresWorkspaceSwitchForExternalCwd: true,
    mutation: 'transaction-prepare',
  },
  canReadArbitrarySource: false,
  canMutateWorkspace: false,
  concurrency: 'unsafe',
  phaseHints: ['Mutate'],
  reason: 'prepare workspace transaction',
} satisfies ToolCapabilitySchema

export const WorkspaceTransactionAmendCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-amend',
  },
  transaction: { scopeFields: ['transactionId'] },
  canReadArbitrarySource: false,
  canMutateWorkspace: false,
  concurrency: 'unsafe',
  phaseHints: ['Mutate'],
  reason: 'amend prepared workspace transaction',
} satisfies ToolCapabilitySchema

export const WorkspaceTransactionApplyCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-apply',
  },
  transaction: { scopeFields: ['transactionId'] },
  canReadArbitrarySource: false,
  concurrency: 'unsafe',
  phaseHints: ['Mutate'],
  reason: 'apply workspace transaction',
} satisfies ToolCapabilitySchema

export const WorkspaceTransactionCommitCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    requiresWorkspaceSwitchForExternalCwd: true,
    mutation: 'transaction-commit',
  },
  canReadArbitrarySource: false,
  canMutateWorkspace: true,
  concurrency: 'unsafe',
  phaseHints: ['Mutate', 'Verify'],
  reason: 'prepare, validate and apply workspace transaction',
} satisfies ToolCapabilitySchema

export const WorkspaceTransactionRollbackCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-rollback',
  },
  transaction: { scopeFields: ['transactionId'] },
  canReadArbitrarySource: false,
  concurrency: 'unsafe',
  phaseHints: ['Mutate'],
  reason: 'rollback workspace transaction',
} satisfies ToolCapabilitySchema

export const WorkspaceTransactionValidateCapability = {
  effectKind: 'read',
  readScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'none' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-validate',
    arbitraryRead: true,
  },
  transaction: { scopeFields: ['transactionId'], preApplyValidationWhenScoped: true },
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay', 'Mutate'],
  reason: 'workspace transaction or path validation',
} satisfies ToolCapabilitySchema

export const WorkspaceTransactionInspectCapability = {
  effectKind: 'transaction_inspect',
  readScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'none' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-inspect',
  },
  transaction: { scopeFields: ['transactionId', 'sessionTransactionIds'] },
  concurrency: 'safe',
  phaseHints: ['Mutate', 'Verify'],
  reason: 'workspace transaction diff inspection',
} satisfies ToolCapabilitySchema

export const WorkspaceTransactionBatchCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-batch',
  },
  concurrency: 'unsafe',
  disabledInOrchestrator: true,
  phaseHints: [],
  reason: 'workspace batch mixes read, write and validation phases',
} satisfies ToolCapabilitySchema

/** 将内核 NOT_SUPPORTED（文本补丁快照相关）补充为对模型更友好的中文上下文。 */
export function augmentPrepareEditSnapshotHints(error: any): void {
  if (!(error instanceof WorkspaceError) || error.reason !== 'NOT_SUPPORTED') {
    return
  }
  const msg = error.message
  if (msg.includes('cannot edit binary files')) {
    error.message = `${msg} 请改用非文本补丁流程处理该二进制文件。`
    error.suggestedNextAction ??=
      '避免对二进制路径使用 replace_text / insert_text 等文本类 operation。'
    return
  }
  if (msg.includes('loaded text snapshot')) {
    error.message = `${msg}${PREPARE_EDIT_TEXT_SNAPSHOT_HINT_ZH}`
    error.suggestedNextAction ??= `确认 operation.path、op.from 或 targetId；必要时重新 ${wsTool.read} 并用返回的 snapshot.revision 作为 baseRevision。`
  }
}

// ---------------------------------------------------------------------------
// Helper: extract kernel from context and assert workspace auth for writes
// ---------------------------------------------------------------------------

export type Ctx = Parameters<VelaTool<Record<string, never>>['execute']>[1]

export async function requireKernel(ctx: Ctx) {
  return ctx.workspace.kernel()
}

export const WorkspaceSearchExcludePresetIds = [
  'vcs',
  'dependencies',
  'build-output',
  'test-artifacts',
  'common-source-noise',
] as const

export type WorkspaceSearchExcludePreset = (typeof WorkspaceSearchExcludePresetIds)[number]

export const WorkspaceSearchExcludePresetGlobs: Record<WorkspaceSearchExcludePreset, readonly string[]> = {
  vcs: ['.git/**'],
  dependencies: ['node_modules/**', '.pnpm/**', '.yarn/**', 'bower_components/**'],
  'build-output': ['dist/**', 'build/**', 'out/**', '.next/**', '.nuxt/**', '.vite/**'],
  'test-artifacts': ['coverage/**', 'test-results/**', 'playwright-report/**', '.nyc_output/**'],
  'common-source-noise': [
    '.git/**',
    'node_modules/**',
    '.pnpm/**',
    '.yarn/**',
    'bower_components/**',
    'dist/**',
    'build/**',
    'out/**',
    '.next/**',
    '.nuxt/**',
    '.vite/**',
    'coverage/**',
    'test-results/**',
    'playwright-report/**',
    '.nyc_output/**',
  ],
}

export function resolveWorkspaceSearchExcludes(
  presets: LooseOptional<WorkspaceSearchExcludePreset[]>,
  exclude: LooseOptional<string[]>
): string[] | undefined {
  const values = [
    ...(presets ?? []).flatMap((preset) => WorkspaceSearchExcludePresetGlobs[preset]),
    ...(exclude ?? []),
  ]
  return optionalWhenLazy(!values.isEmpty, () => [...new Set(values)])
}

export function hasSearchNoiseExclusion(
  presets: LooseOptional<WorkspaceSearchExcludePreset[]>,
  exclude: LooseOptional<string[]>
): boolean {
  if (presets?.includes('common-source-noise')) return true
  const coveredByPreset = new Set(presets ?? [])
  if (
    coveredByPreset.has('vcs') &&
    coveredByPreset.has('dependencies') &&
    coveredByPreset.has('build-output') &&
    coveredByPreset.has('test-artifacts')
  ) {
    return true
  }
  const excludeText = (exclude ?? []).join('\n')
  return ['.git', 'node_modules', 'dist', 'coverage'].every((marker) =>
    excludeText.includes(marker)
  )
}

export function isBroadWorkspaceScope(pathValue: LooseOptional<string>): boolean {
  const pathText = normalizeToolPath(pathValue)
  return !pathText || pathText === '.'
}

export function buildDiscoveryPreflight(
  action: string,
  input: {
    confirmRisk?: boolean
    exclude?: string[]
    excludeGitignored?: boolean
    excludePresets?: WorkspaceSearchExcludePreset[]
    path?: string
    recursive?: boolean
    query?: string
    glob?: string
    extensions?: string[]
  }
): Nullable<ReturnType<typeof buildModelPreflightResult>> {
  if (input.confirmRisk) return null
  const advisories: ModelPreflightAdvisory[] = []
  const hasFilters = !!(input.query?.trim() || input.glob?.trim() || input.extensions?.length)
  const broadTraversal = isBroadWorkspaceScope(input.path) && (input.recursive || hasFilters)
  const broadSearch = action === wsTool.search && isBroadWorkspaceScope(input.path)
  if (
    (broadTraversal || broadSearch) &&
    isFalse(input.excludeGitignored) &&
    !hasSearchNoiseExclusion(input.excludePresets, input.exclude)
  ) {
    advisories.push({
      code: 'workspace-broad-discovery-without-excludes',
      severity: 'caution',
      message:
        '本次工作区发现/搜索范围较宽，且已关闭默认 .gitignore 排除，但没有显式排除依赖、构建产物、测试产物或版本控制目录。',
      suggestions: [
        '按项目情况补充 excludePresets:["common-source-noise"] 或更精确的 exclude。',
        '保留默认 excludeGitignored:true，让 .gitignore 继续收窄扫描范围。',
        '将 path 缩小到 src、packages、apps 等目标子树。',
        `如确实需要全量扫描，请带 ${MODEL_PREFLIGHT_CONFIRM_FIELD}:true 重试。`,
      ],
    })
  }
  return advisories.isEmpty ? null : buildModelPreflightResult(action, advisories)
}

export interface WorkspaceFileTreeNode {
  name: string
  path: string
  type: 'file' | 'directory'
  children?: WorkspaceFileTreeNode[]
}

export function workspaceTreeRootPath(pathValue: LooseOptional<string>): string {
  const normalized = normalizeToolPath(pathValue)
  return normalized || '.'
}

export function sortWorkspaceTreeChildren(node: WorkspaceFileTreeNode): void {
  node.children?.sort((left, right) => {
    if (left.type !== right.type) return left.type === 'directory' ? -1 : 1
    return left.name.localeCompare(right.name)
  })
  node.children?.forEach(sortWorkspaceTreeChildren)
}

export function buildWorkspaceFileTree(
  entries: Array<{ path: string; type: 'file' | 'directory' }>,
  pathValue: LooseOptional<string>
): WorkspaceFileTreeNode {
  const rootPath = workspaceTreeRootPath(pathValue)
  const rootName = rootPath === '.' ? '.' : rootPath.split('/').at(-1) || rootPath
  const root: WorkspaceFileTreeNode = {
    name: rootName,
    path: rootPath,
    type: 'directory',
    children: [],
  }

  const directoryByPath = new Map<string, WorkspaceFileTreeNode>([[root.path, root]])

  const getOrCreateDirectory = (directoryPath: string): WorkspaceFileTreeNode => {
    const normalizedDirectoryPath = normalizeToolPath(directoryPath) || '.'
    const existing = directoryByPath.get(normalizedDirectoryPath)
    if (existing) return existing
    const parentPath = normalizedDirectoryPath.includes('/')
      ? normalizedDirectoryPath.split('/').slice(0, -1).join('/')
      : '.'
    const parent = getOrCreateDirectory(parentPath)
    const node: WorkspaceFileTreeNode = {
      name: normalizedDirectoryPath.split('/').at(-1) || normalizedDirectoryPath,
      path: normalizedDirectoryPath,
      type: 'directory',
      children: [],
    }
    parent.children ??= []
    parent.children.push(node)
    directoryByPath.set(normalizedDirectoryPath, node)
    return node
  }

  for (const entry of entries) {
    const normalizedPath = normalizeToolPath(entry.path)
    if (!normalizedPath || normalizedPath === root.path) continue
    const parentPath = normalizedPath.includes('/')
      ? normalizedPath.split('/').slice(0, -1).join('/')
      : '.'
    const parent = getOrCreateDirectory(parentPath)
    const existing = parent.children?.find((child) => child.path === normalizedPath)
    if (existing) {
      existing.type = entry.type
      if (entry.type === 'directory') existing.children ??= []
      continue
    }
    const node: WorkspaceFileTreeNode = {
      name: normalizedPath.split('/').at(-1) || normalizedPath,
      path: normalizedPath,
      type: entry.type,
      children: optionalWhenLazy((entry.type === 'directory'), () => []),
    }
    parent.children ??= []
    parent.children.push(node)
    if (entry.type === 'directory') directoryByPath.set(normalizedPath, node)
  }

  sortWorkspaceTreeChildren(root)
  return root
}

// ---------------------------------------------------------------------------
// Mutation tools — require workspace authorisation
// ---------------------------------------------------------------------------

export const WorkspaceSymbolSelectorSchema = z
  .object({
    kind: z.string().optional().describe(
      parameterDescription({
        description: '符号类型。',
        usage: ['例如 function、class、method、interface。'],
      })
    ),
    name: z.string().min(1).describe(
      parameterDescription({
        description: '符号名。',
      })
    ),
    container: z.string().optional().describe(
      parameterDescription({
        description: '符号所在容器。',
        usage: ['例如类名或命名空间名。'],
      })
    ),
  })
  .describe(
    parameterDescription({
      description: '符号选择器。',
      notes: [`更稳的方式是先 ${wsTool.resolveTarget}，再把 targetId 放到 operations[].targetId。`],
    })
  )

export const WorkspaceEditOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('replace_text'),
    path: z.string().optional().describe(
      parameterDescription({
        description: '目标文件。',
        notes: ['未提供 targetId 时必填。'],
      })
    ),
    oldText: z.string().optional().describe(
      parameterDescription({
        description: '要替换的唯一旧文本。',
        notes: ['未提供 targetId 或 range 时必填。'],
      })
    ),
    newText: z.string().describe(
      parameterDescription({
        description: '替换后的文本。',
      })
    ),
    anchors: z
      .object({
        before: z.string().optional(),
        after: z.string().optional(),
        mustContain: z.array(z.string()).optional(),
      })
      .optional()
      .describe(
        parameterDescription({
          description: '锚点约束。',
          notes: ['用于降低旧文本误命中的风险。'],
        })
      ),
  }),
  z.object({
    type: z.literal('delete_text'),
    path: z.string().optional().describe(
      parameterDescription({
        description: '目标文件。',
        notes: ['未提供 targetId 时必填。'],
      })
    ),
    oldText: z.string().optional().describe(
      parameterDescription({
        description: '要删除的唯一旧文本。',
        notes: ['未提供 targetId 或 range 时必填。'],
      })
    ),
  }),
  z.object({
    type: z.literal('insert_text'),
    path: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '目标文件。',
          notes: ['通常配合 operations[].targetId 提供插入 range。'],
        })
      ),
    position: z.enum(['before', 'after']).describe(
      parameterDescription({
        description: '插入位置。',
        values: ['before：插入到 target range 前。', 'after：插入到 target range 后。'],
      })
    ),
    text: z.string().describe(
      parameterDescription({
        description: '要插入的文本。',
      })
    ),
  }),
  z.object({
    type: z.literal('insert_text_at_anchor'),
    path: z.string().min(1).describe(
      parameterDescription({
        description: '目标文件。',
      })
    ),
    anchorText: z.string().min(1).describe(
      parameterDescription({
        description: '唯一锚点文本。',
      })
    ),
    position: z.enum(['before', 'after']).describe(
      parameterDescription({
        description: '插入位置。',
        values: ['before：插入到 anchorText 前。', 'after：插入到 anchorText 后。'],
      })
    ),
    text: z.string().describe(
      parameterDescription({
        description: '要插入的文本。',
      })
    ),
    expectedMatches: z.number().int().positive().optional().describe(
      parameterDescription({
        description: '期望锚点命中次数。',
        notes: ['默认 1。'],
      })
    ),
    skipIfAlreadyPresent: z.boolean().optional().describe(
      parameterDescription({
        description: '文本已存在时是否跳过。',
      })
    ),
  }),
  z.object({
    type: z.literal('append_text'),
    path: z.string().min(1).describe(
      parameterDescription({
        description: '目标文件。',
      })
    ),
    text: z.string().describe(
      parameterDescription({
        description: '追加文本。',
      })
    ),
    skipIfAlreadyPresent: z.boolean().optional().describe(
      parameterDescription({
        description: '文本已存在时是否跳过。',
      })
    ),
  }),
  z.object({
    type: z.literal('prepend_text'),
    path: z.string().min(1).describe(
      parameterDescription({
        description: '目标文件。',
      })
    ),
    text: z.string().describe(
      parameterDescription({
        description: '前置文本。',
      })
    ),
    skipIfAlreadyPresent: z.boolean().optional().describe(
      parameterDescription({
        description: '文本已存在时是否跳过。',
      })
    ),
  }),
  z.object({
    type: z.literal('create_file'),
    path: z.string().min(1).describe(
      parameterDescription({
        description: '要创建的文件路径。',
      })
    ),
    content: z.string().describe(
      parameterDescription({
        description: '文件内容。',
      })
    ),
    overwrite: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '是否允许覆盖已有文件。',
          notes: ['普通文本修改不要使用 create_file overwrite。'],
        })
      ),
  }),
  z.object({
    type: z.literal('delete_file'),
    path: z.string().min(1).describe(
      parameterDescription({
        description: '要删除的文件路径。',
      })
    ),
  }),
  z.object({
    type: z.literal('rename_file'),
    from: z.string().min(1).describe(
      parameterDescription({
        description: '原文件路径。',
      })
    ),
    to: z.string().min(1).describe(
      parameterDescription({
        description: '新文件路径。',
      })
    ),
  }),
  z.object({
    type: z.literal('replace_symbol'),
    symbol: WorkspaceSymbolSelectorSchema.optional(),
    replacement: z.string().describe(
      parameterDescription({
        description: '替换后的符号或函数体文本。',
      })
    ),
    mode: z
      .enum(['whole', 'body'])
      .optional()
      .describe(
        parameterDescription({
          description: '符号替换模式。',
          values: ['whole：替换整个符号。', 'body：仅替换函数或方法体。'],
        })
      ),
  }),
  z.object({
    type: z.literal('insert_before_symbol'),
    symbol: WorkspaceSymbolSelectorSchema.optional(),
    text: z.string().describe(
      parameterDescription({
        description: '插入到符号前的文本。',
      })
    ),
  }),
  z.object({
    type: z.literal('insert_after_symbol'),
    symbol: WorkspaceSymbolSelectorSchema.optional(),
    text: z.string().describe(
      parameterDescription({
        description: '插入到符号后的文本。',
      })
    ),
  }),
  z.object({
    type: z.literal('add_import'),
    path: z.string().optional().describe(
      parameterDescription({
        description: '目标 JS/TS 文件。',
        notes: ['未提供 targetId 时必填。'],
      })
    ),
    importStatement: z.string().optional().describe(
      parameterDescription({
        description: '完整 import 语句。',
      })
    ),
    module: z.string().optional().describe(
      parameterDescription({
        description: '模块路径。',
        usage: ['例如 ./auth。'],
      })
    ),
    named: z.array(z.string()).optional().describe(
      parameterDescription({
        description: '命名导入列表。',
      })
    ),
    defaultImport: z.string().optional().describe(
      parameterDescription({
        description: '默认导入名。',
      })
    ),
    namespaceImport: z.string().optional().describe(
      parameterDescription({
        description: '命名空间导入名。',
      })
    ),
    sideEffectOnly: z.boolean().optional().describe(
      parameterDescription({
        description: '是否为 side-effect import。',
      })
    ),
    dedupe: z.boolean().optional().describe(
      parameterDescription({
        description: '是否去重。',
        notes: ['默认去重。'],
      })
    ),
  }),
  z.object({
    type: z.literal('remove_import'),
    path: z.string().optional().describe(
      parameterDescription({
        description: '目标 JS/TS 文件。',
        notes: ['未提供 targetId 时必填。'],
      })
    ),
    importStatement: z.string().optional().describe(
      parameterDescription({
        description: '完整 import 语句。',
      })
    ),
    moduleSpecifier: z.string().optional().describe(
      parameterDescription({
        description: '要移除的模块 specifier。',
      })
    ),
    module: z.string().optional().describe(
      parameterDescription({
        description: 'moduleSpecifier 的别名。',
      })
    ),
    name: z.string().optional().describe(
      parameterDescription({
        description: '要移除的命名导入。',
      })
    ),
  }),
  z.object({
    type: z.literal('json_patch'),
    path: z.string().optional().describe(
      parameterDescription({
        description: '目标 JSON 文件。',
        notes: ['未提供 targetId 时必填。'],
      })
    ),
    patches: z
      .array(
        z.object({
          op: z.enum(['add', 'remove', 'replace']).describe(
            parameterDescription({
              description: 'JSON Patch 操作类型。',
              values: [
                'add：新增路径对应的值。',
                'remove：删除路径对应的值。',
                'replace：替换路径对应的值。',
              ],
            })
          ),
          path: z.string().describe(
            parameterDescription({
              description: 'JSON Pointer。',
              usage: ['例如 /enabled。'],
            })
          ),
          value: z.unknown().optional(),
        })
      )
      .min(1)
      .describe(
        parameterDescription({
          description: 'JSON Patch 操作列表。',
        })
      ),
  }),
  z.object({
    type: z.literal('custom'),
    adapterId: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '目标 adapter 或 strategy id。',
          notes: ['只有注册扩展处理器时才使用。'],
        })
      ),
    payload: z.unknown().describe(
      parameterDescription({
        description: '扩展处理器私有 payload。',
        notes: ['不是内置通用编辑方式。'],
      })
    ),
  }),
])

export type WorkspaceEditOperationInput = z.infer<typeof WorkspaceEditOperationSchema>

export const WorkspacePrepareEditOperationItemSchema = z.object({
  operation: WorkspaceEditOperationSchema.describe(
    parameterDescription({
      description: '具体编辑操作对象。',
      notes: ['按 type 选择对应字段。'],
    })
  ),
  targetId: z.string().optional().describe(
    parameterDescription({
      description: '稳定目标 id。',
      notes: [`来自 ${wsTool.resolveTarget} 的结果。`],
    })
  ),
  constraints: z.record(z.string(), z.unknown()).optional().describe(
    parameterDescription({
      description: '额外编辑约束。',
    })
  ),
  reason: z.string().optional().describe(
    parameterDescription({
      description: '本项编辑原因。',
    })
  ),
})

export const WorkspacePrepareEditSchema = z.object({
  operations: z.array(WorkspacePrepareEditOperationItemSchema).min(1).describe(
    parameterDescription({
      description: '要准备的编辑操作列表。',
    })
  ),
  evidenceId: z.string().optional().describe(
    parameterDescription({
      description: '证据包 id。',
      notes: [`来自 ${wsTool.buildEvidence}。`],
    })
  ),
  baseRevision: z
    .string()
    .optional()
    .describe(
      parameterDescription({
        description: '期望的文件 revision。',
        notes: ['来自最近一次带版本快照的读取；磁盘已变更时返回 BASE_REVISION_MISMATCH。'],
      })
    ),
  dryRun: z.boolean().optional().default(false).describe(
    parameterDescription({
      description: '是否只预览不写盘。',
    })
  ),
  cwd: z.string().optional().describe(workspaceCwdDescription),
  confirmRisk: z
    .boolean()
    .optional()
    .describe(
      parameterDescription({
        description: '是否确认执行风险预检拦截的编辑。',
        notes: ['仅当返回 needs_model_confirmation 后仍需执行时传 true。'],
      })
    ),
})

export type WorkspacePrepareEditInput = z.infer<typeof WorkspacePrepareEditSchema>

export const WorkspaceAmendEditSchema = z.object({
  transactionId: z.string().min(1).describe(
    parameterDescription({
      description: '要修补的已准备事务 ID。',
    })
  ),
  operations: z
    .array(WorkspacePrepareEditOperationItemSchema)
    .min(1)
    .describe(
      parameterDescription({
        description: '追加到事务上的修补操作。',
      })
    ),
  evidenceId: z.string().optional().describe(
    parameterDescription({
      description: '证据包 id。',
    })
  ),
  metadata: z.record(z.string(), z.unknown()).optional().describe(
    parameterDescription({
      description: '附加元数据。',
    })
  ),
  confirmRisk: z
    .boolean()
    .optional()
    .describe(
      parameterDescription({
        description: '是否确认执行风险预检拦截的修补。',
        notes: ['仅当返回 needs_model_confirmation 后仍需执行时传 true。'],
      })
    ),
})

export type WorkspaceAmendEditInput = z.infer<typeof WorkspaceAmendEditSchema>

export const WorkspaceCommitEditSchema = WorkspacePrepareEditSchema.omit({ dryRun: true }).extend({
  autoApply: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      parameterDescription({
        description: '校验通过后是否自动应用事务。',
        notes: ['默认 true；设为 false 时只预览和校验，不写盘。'],
      })
    ),
  autoFix: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      parameterDescription({
        description: '校验失败时是否运行对应 fixer。',
        notes: [
          '默认 true；可修复问题会作为 amendment 合入同一事务。',
          'Prettier/ESLint 默认视为最终整理，显式放入 checks 时才运行。',
        ],
      })
    ),
  split: z
    .enum(['auto', 'off'])
    .optional()
    .default('auto')
    .describe(
      parameterDescription({
        description: '大变更拆分策略。',
        values: ['auto：必要时自动拆分子事务。', 'off：不自动拆分。'],
        notes: ['默认 auto。'],
      })
    ),
  checks: z
    .array(z.string().min(1))
    .optional()
    .describe(
      parameterDescription({
        description: '要运行的注册校验器名称。',
        notes: ['默认跳过 external.prettier/external.eslint；显式传入时才运行。'],
      })
    ),
  postconditions: z
    .array(z.object({ type: z.string(), value: z.unknown() }))
    .optional()
    .describe(
      parameterDescription({
        description: '额外后置条件检查。',
        notes: ['基于事务暂存后的内容执行。'],
      })
    ),
})

export type WorkspaceCommitEditInput = z.infer<typeof WorkspaceCommitEditSchema>

export const WorkspacePrepareEditPresetSchema = z.object({
  path: z.string().min(1).describe(
    parameterDescription({
      description: '要修改的文件路径。',
    })
  ),
  oldText: z.string().min(1).describe(
    parameterDescription({
      description: '要替换的唯一旧文本。',
    })
  ),
  newText: z.string().describe(
    parameterDescription({
      description: '替换后的文本。',
    })
  ),
  baseRevision: z
    .string()
    .optional()
    .describe(
      parameterDescription({
        description: '期望的文件 revision。',
        notes: [`来自最近一次 ${wsTool.read} 的 snapshot.revision。`],
      })
    ),
  dryRun: z.boolean().optional().default(false).describe(
    parameterDescription({
      description: '是否只预览不写盘。',
    })
  ),
  cwd: z.string().optional().describe(workspaceCwdDescription),
  reason: z.string().optional().describe(
    parameterDescription({
      description: '本次替换原因。',
    })
  ),
  confirmRisk: z.boolean().optional().describe(
    parameterDescription({
      description: '是否确认执行风险预检拦截的替换。',
    })
  ),
})

export type WorkspacePrepareEditPresetInput = z.infer<typeof WorkspacePrepareEditPresetSchema>

export const WorkspacePrepareEditGuidedOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('replace_text'),
    path: z.string().min(1),
    oldText: z.string().min(1),
    newText: z.string(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('delete_text'),
    path: z.string().min(1),
    oldText: z.string().min(1),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('insert_text_at_anchor'),
    path: z.string().min(1),
    anchorText: z.string().min(1),
    position: z.enum(['before', 'after']),
    text: z.string(),
    expectedMatches: z.number().int().positive().optional(),
    skipIfAlreadyPresent: z.boolean().optional(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('append_text'),
    path: z.string().min(1),
    text: z.string(),
    skipIfAlreadyPresent: z.boolean().optional(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('prepend_text'),
    path: z.string().min(1),
    text: z.string(),
    skipIfAlreadyPresent: z.boolean().optional(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('create_file'),
    path: z.string().min(1),
    content: z.string(),
    overwrite: z.boolean().optional(),
    reason: z.string().optional(),
  }),
])

export const WorkspacePrepareEditGuidedSchema = z.object({
  edits: z
    .array(WorkspacePrepareEditGuidedOperationSchema)
    .min(1)
    .describe(
      parameterDescription({
        description: '常用编辑操作列表。',
        notes: ['需要符号、import、json 或 custom 等高级操作时切换 direct 或 expert。'],
      })
    ),
  baseRevision: z
    .string()
    .optional()
    .describe(
      parameterDescription({
        description: '期望的文件 revision。',
        notes: [`来自最近一次 ${wsTool.read} 的 snapshot.revision。`],
      })
    ),
  dryRun: z.boolean().optional().default(false).describe(
    parameterDescription({
      description: '是否只预览不写盘。',
    })
  ),
  cwd: z.string().optional().describe(workspaceCwdDescription),
  confirmRisk: z.boolean().optional().describe(
    parameterDescription({
      description: '是否确认执行风险预检拦截的 guided 编辑。',
    })
  ),
})

export type WorkspacePrepareEditGuidedInput = z.infer<typeof WorkspacePrepareEditGuidedSchema>

export function normalizeWorkspacePrepareEditPreset(
  input: WorkspacePrepareEditPresetInput
): WorkspacePrepareEditInput {
  return {
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: input.path,
          oldText: input.oldText,
          newText: input.newText,
        },
        reason: input.reason,
      },
    ],
    baseRevision: input.baseRevision,
    dryRun: input.dryRun,
    cwd: input.cwd,
    confirmRisk: input.confirmRisk,
  }
}

export function normalizeWorkspacePrepareEditGuided(
  input: WorkspacePrepareEditGuidedInput
): WorkspacePrepareEditInput {
  return {
    operations: input.edits.map((edit) => {
      const { reason, ...operation } = edit
      return {
        operation,
        reason,
      }
    }),
    baseRevision: input.baseRevision,
    dryRun: input.dryRun,
    cwd: input.cwd,
    confirmRisk: input.confirmRisk,
  }
}

export function editOperationPaths(operation: WorkspaceEditOperationInput): Array<LooseOptional<string>> {
  switch (operation.type) {
    case 'rename_file':
      return [operation.from, operation.to]
    case 'replace_text':
    case 'delete_text':
    case 'insert_text':
    case 'insert_text_at_anchor':
    case 'append_text':
    case 'prepend_text':
    case 'create_file':
    case 'delete_file':
    case 'add_import':
    case 'remove_import':
    case 'json_patch':
      return [operation.path]
    case 'replace_symbol':
    case 'insert_before_symbol':
    case 'insert_after_symbol':
    case 'custom':
      return []
  }
}

export function buildEditPreflight(
  action: string,
  input: {
    confirmRisk?: boolean
    operations: Array<{ operation: WorkspaceEditOperationInput; targetId?: string }>
  }
): Nullable<ReturnType<typeof buildModelPreflightResult>> {
  if (input.confirmRisk) return null
  const operations = input.operations.map((item) => item.operation)
  const operationTypes = operations.map((operation) => operation.type)
  const paths = operations.flatMap(editOperationPaths)
  const advisories = [...riskyPathAdvisories(paths, '编辑操作')]
  const overwriteCreates = operations.filter(
    (operation) => operation.type === 'create_file' && operation.overwrite
  )
  if (!overwriteCreates.isEmpty) {
    advisories.push({
      code: 'workspace-create-file-overwrite',
      severity: 'danger',
      message: '本次 create_file 使用 overwrite:true，可能覆盖已有文件。',
      paths: uniqueValues(overwriteCreates.flatMap(editOperationPaths)),
      suggestions: [
        '先读取目标路径确认内容，或改成更窄的文本/结构化编辑。',
        `确认必须覆盖时带 ${MODEL_PREFLIGHT_CONFIRM_FIELD}:true 重试。`,
      ],
    })
  }
  if (operationTypes.includes('custom')) {
    advisories.push({
      code: 'workspace-custom-edit-operation',
      severity: 'caution',
      message:
        'custom 是扩展点，不是内置通用编辑方式；请确认当前工作区确实注册了对应 adapter/strategy。',
      suggestions: [
        '优先选择内置 operation。',
        `确认扩展处理器存在时带 ${MODEL_PREFLIGHT_CONFIRM_FIELD}:true 重试。`,
      ],
    })
  }
  return advisories.isEmpty ? null : buildModelPreflightResult(action, advisories)
}

/**
 * velaros_workspace_apply_edit
 *
 * 注意：这里没有再调 prepareWorkspaceMutation；工作区级授权在 prepare
 * 阶段确认。工作区一旦授权开放，内部 diff 风险只作为模型审阅元数据，
 * 不再由工具层按 low/high 风险二次拦截。
 */
export function transactionPreflightAdvisories(tx: any): ModelPreflightAdvisory[] {
  if (!isPlainObject(tx)) return []
  const changedFiles = isArray(tx.changedFiles) ? tx.changedFiles.filter(isString) : []
  const advisories = [...riskyPathAdvisories(changedFiles, '事务提交')]
  return advisories
}

export function summarizePreparedTransaction(tx: PreparedTransaction) {
  return {
    transactionId: tx.transactionId,
    changedFiles: tx.changedFiles,
    changedLines: tx.changedLines,
    risk: tx.risk,
    patchCount: tx.patches.length,
    createdAt: tx.createdAt,
  }
}

export function flattenApplyResult(applyResult: ApplyResult) {
  return {
    oldRevisions: applyResult.oldRevisions,
    newRevisions: applyResult.newRevisions,
    rebasedFiles: toOptional(applyResult.rebasedFiles),
    gitTrackedFiles: toOptional(applyResult.gitTrackedFiles),
  }
}

export const CommitAutoApplyMaxChangedFiles = 1
export const CommitAutoApplyMaxChangedLines = 200
export const CommitEditFinalizerCheckIds = new Set(['external.prettier', 'external.eslint'])
export const CommitEditNoDefaultValidatorCheck = '__velaros_commit_edit_no_default_finalizers__'

export interface CommitEditPreparedGroup {
  groupId: string
  operations: WorkspaceCommitEditInput['operations']
  tx: PreparedTransaction
  validation: ValidationResult
  fix?: FixResult
}

export function modelVisibleErrorMessage(error: any): string {
  const errorObject = toErrorObject(error)
  const message = errorObject.message
  if (isNonBlankString(message)) return message
  return '工具执行失败，但没有提供可读错误信息。'
}

export function modelVisibleErrorDiagnostic(source: string, error: any, path?: string): Diagnostic {
  const errorObject = toErrorObject(error)
  return {
    severity: 'error',
    source,
    path: toOptional(path),
    message: modelVisibleErrorMessage(error),
    data: errorObject,
  }
}

export function buildToolErrorResult(action: string, error: any, extra: Record<string, any> = {}) {
  const errorObject = toErrorObject(error)
  const diagnostic = modelVisibleErrorDiagnostic(action, error)
  return {
    status: 'error' as const,
    action,
    changed: false,
    applied: false,
    message: diagnostic.message,
    error: errorObject,
    diagnostics: [diagnostic],
    ...extra,
  }
}

export async function resolveCommitValidationChecks(
  kernel: WorkspaceKernel,
  checks: WorkspaceCommitEditInput['checks']
): Promise<{ checks?: string[]; deferredFinalizerChecks: string[] }> {
  if (checks?.length) {
    return {
      checks,
      deferredFinalizerChecks: [],
    }
  }

  const status = await kernel.status()
  const checksWithoutFinalizers = status.validators.filter(
    (validator) => !CommitEditFinalizerCheckIds.has(validator)
  )
  return {
    checks: !checksWithoutFinalizers.isEmpty
      ? checksWithoutFinalizers
      : [CommitEditNoDefaultValidatorCheck],
    deferredFinalizerChecks: status.validators.filter((validator) =>
      CommitEditFinalizerCheckIds.has(validator)
    ),
  }
}

export function buildModelReviewResult(
  action: string,
  reasons: string[],
  extra: Record<string, any> = {}
) {
  return {
    status: 'needs_model_review' as const,
    action,
    changed: false,
    applied: false,
    message:
      '本次编辑已停止在模型审核阶段；工具没有写盘。模型可以审阅 diff/diagnostics，用 amend_edit 修补一个或多个点，或拆小后重试。',
    reasons,
    nextActions: [
      `如果只是局部问题，用 ${wsTool.amendEdit} 对对应 transactionId 追加一个或多个修补 operation，然后重新 validate/commit。`,
      '如果范围过大或目标错误，缩小 operations 后重新提交。',
      `如果确认需要人工分步审阅，改用 ${wsTool.prepareEdit} → ${wsTool.diff}/${wsTool.validate} → ${wsTool.applyEdit}。`,
    ],
    ...extra,
  }
}

export function preflightToModelReview(preflight: ReturnType<typeof buildModelPreflightResult>) {
  return buildModelReviewResult(
    preflight.action,
    preflight.advisories.map((advisory) => advisory.message),
    {
      advisories: preflight.advisories,
    }
  )
}

export function operationRequiresReview(operation: WorkspaceEditOperationInput): Nullable<string> {
  if (operation.type === 'delete_file') return '包含删除文件操作'
  if (operation.type === 'rename_file') return '包含重命名文件操作'
  if (operation.type === 'create_file' && operation.overwrite) return '包含覆盖式创建文件操作'
  if (operation.type === 'custom') return '包含 custom 扩展编辑操作'
  return null
}

export function commitGroupKey(
  item: WorkspacePrepareEditInput['operations'][number],
  index: number
): string {
  const paths = editOperationPaths(item.operation).filter(isNonBlankString)
  if (paths.length === 1) return `file:${paths[0]}`
  if (item.targetId) return `target:${item.targetId}`
  if (paths.length > 1) return `multi:${paths.join('->')}`
  return `operation:${index}`
}

export function splitCommitOperations(
  operations: WorkspaceCommitEditInput['operations'],
  mode: WorkspaceCommitEditInput['split']
): Array<{ groupId: string; operations: WorkspaceCommitEditInput['operations'] }> {
  if (mode === 'off' || operations.length <= 1) {
    return [{ groupId: 'all', operations }]
  }

  const groups = new Map<string, WorkspaceCommitEditInput['operations']>()
  operations.forEach((operation, index) => {
    const key = commitGroupKey(operation, index)
    const current = groups.get(key) ?? []
    current.push(operation)
    groups.set(key, current)
  })

  return [...groups.entries()].map(([groupId, groupOperations]) => ({
    groupId,
    operations: groupOperations,
  }))
}

export function transactionRequiresModelReview(
  tx: PreparedTransaction,
  operations: WorkspaceCommitEditInput['operations']
): string[] {
  const reasons = operations
    .map((item) => operationRequiresReview(item.operation))
    .filter(isNonBlankString)
  if (tx.risk !== 'low') reasons.push(`事务风险为 ${tx.risk}`)
  if (tx.changedFiles.length > CommitAutoApplyMaxChangedFiles) {
    reasons.push(`事务涉及 ${tx.changedFiles.length} 个文件`)
  }
  if (tx.changedLines > CommitAutoApplyMaxChangedLines) {
    reasons.push(
      `事务变更 ${tx.changedLines} 行，超过自动应用阈值 ${CommitAutoApplyMaxChangedLines}`
    )
  }
  return [...new Set(reasons)]
}

export function summarizeCommitGroup(group: CommitEditPreparedGroup) {
  return {
    groupId: group.groupId,
    transactionId: group.tx.transactionId,
    changedFiles: group.tx.changedFiles,
    changedLines: group.tx.changedLines,
    risk: group.tx.risk,
    validation: group.validation,
    fix: group.fix,
    prepared: summarizePreparedTransaction(group.tx),
  }
}

export interface WorkspaceDiffResult {
  diff: string
  changedFiles: string[]
  changedLines: number
}

export function combineWorkspaceDiffResults(results: WorkspaceDiffResult[]): WorkspaceDiffResult {
  return {
    diff: results
      .map((result) => result.diff)
      .filter(Boolean)
      .join('\n'),
    changedFiles: [...new Set(results.flatMap((result) => result.changedFiles))],
    changedLines: results.reduce((sum, result) => sum + result.changedLines, 0),
  }
}

export type WorkspaceBatchTaskType =
  | 'read'
  | 'search'
  | 'resolve'
  | 'prepare'
  | 'apply'
  | 'validate'
  | 'rollback'

export const WorkspaceBatchTaskTypeSchema = z.enum([
  'read',
  'search',
  'resolve',
  'prepare',
  'apply',
  'validate',
  'rollback',
]).describe(
  parameterDescription({
    description: '批处理任务类型。',
    values: [
      'read：读取文件内容。',
      'search：搜索文件正文。',
      'resolve：解析稳定目标。',
      'prepare：准备编辑事务。',
      'apply：应用事务。',
      'validate：运行校验。',
      'rollback：回滚已应用事务。',
    ],
  })
)
