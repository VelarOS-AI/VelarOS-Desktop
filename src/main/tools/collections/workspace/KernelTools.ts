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
  isPlainObject,
  isString,
} from '@velaros/core/typeGuards'
import type { ToolCapabilitySchema } from '@velaros/core/types'
import { optionalWhenLazy } from '@velaros/core/utils/optionalWhen'
import type {
  ApplyResult,
  Diagnostic,
  FixResult,
  PreparedTransaction,
  TrustLabel,
  ValidationResult,
  WorkspaceKernel,
} from '@velaros/workspace'
import {
  editIntentSchema,
  editOperationUnion,
  postconditionSchema,
  toErrorObject,
  WorkspaceError,
} from '@velaros/workspace'

import {
  compactStructuredParameterDescription,
  compactStructuredToolDescription,
  renderParameterDescription,
  renderToolDescription,
  type StructuredParameterDescriptionSpec,
  type StructuredToolDescriptionSpec,
  structureToolDescriptionForModel,
  type ToolDescriptionDetail,
} from '../../ToolDescription'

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

/**
 * 工作区内核工具面向模型的描述详细程度（L4 渐进式披露）。这是单一开关，一行即可回退：
 * 'compact'（默认）压缩工具描述与参数描述里的建议性分节；'full' 保留作者写下的全部要点。
 * 始终完整保留：工具级 `强制流程` 门禁、参数级 `取值` 枚举。
 */
export const WorkspaceToolDescriptionDetail: ToolDescriptionDetail = 'compact'

/** 渲染结构化参数描述；compact 模式下保留 描述/取值，仅压缩 用法/注意 到首条。 */
export function parameterDescription(spec: StructuredParameterDescriptionSpec): string {
  const rendered = renderParameterDescription(spec)
  return WorkspaceToolDescriptionDetail === 'compact'
    ? compactStructuredParameterDescription(rendered)
    : rendered
}

/** 按详细程度处理单个工具及其 surfaces 的结构化描述。 */
function withToolDescriptionDetail<T extends VelaTool<any>>(
  tool: T,
  detail: ToolDescriptionDetail
): T {
  if (detail === 'full') return tool
  const next: T = { ...tool, description: compactStructuredToolDescription(tool.description) }
  if (isPresent(next.surfaces)) {
    next.surfaces = Object.fromEntries(
      Object.entries(next.surfaces).map(([id, surface]) => [
        id,
        isPresent(surface)
          ? { ...surface, description: compactStructuredToolDescription(surface.description) }
          : surface,
      ])
    ) as T['surfaces']
  }
  return next
}

/** 对整组工作区内核工具应用统一的描述详细程度，保留精确的逐键类型。 */
export function applyWorkspaceToolDescriptionDetail<T extends Record<string, VelaTool<any>>>(
  tools: T,
  detail: ToolDescriptionDetail
): T {
  if (detail === 'full') return tools
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => [name, withToolDescriptionDetail(tool, detail)])
  ) as T
}

export const workspaceCwdDescription = parameterDescription({
  description: '当前工作区内的执行目录。',
  usage: ['传相对工作区根目录的子目录；只有指向其它项目时才进入或切换目标工作区。'],
})

// ---------------------------------------------------------------------------
// 复用型参数描述（单一来源）—— 同一参数在多个工具/批处理 schema 里出现时，
// 统一从这里取，避免手抄多份、措辞漂移，降低维护成本（对齐 tool-concepts 思路）。
// ---------------------------------------------------------------------------

export const workspaceExtensionsParam = parameterDescription({
  description: '扩展名过滤。',
  usage: ['传不带点号的扩展名，如 ts、tsx。'],
  notes: ['内部会转换成对应 glob。'],
})

export const workspaceExcludePresetsParam = parameterDescription({
  description: '常用排除预设。',
  values: [
    'vcs：版本控制目录，例如 .git。',
    'dependencies：依赖目录，例如 node_modules、.pnpm、.yarn。',
    'build-output：构建产物目录，例如 dist、build、out。',
    'test-artifacts：测试产物目录，例如 coverage、test-results、playwright-report。',
    'common-source-noise：上述常见源码噪声合集。',
  ],
})

export const workspaceExcludeParam = parameterDescription({
  description: '额外排除的 glob。',
  usage: ['例如 **/*.snap 或 fixtures/**。'],
  notes: ['会叠加在默认 .gitignore 排除之后。'],
})

export const workspaceExcludeGitignoredParam = parameterDescription({
  description: '是否遵守 .gitignore 与 git exclude。',
  notes: ['根目录默认 true；明确 path 子树时默认 false。'],
})

export const workspaceAllowUnboundedParam = parameterDescription({
  description: '是否显式允许无界读取。',
  usage: [
    '只有确认文件足够小或调用方能承受完整内容时才传 true；默认必须提供 range、maxBytes 或 maxChars。',
  ],
})

export const workspaceBaseRevisionsParam = parameterDescription({
  description: '期望的文件 revision 映射。',
  usage: ['键是 paths 中的工作区相对路径，值是该路径期望的 revision。'],
})

export const workspaceRegexParam = parameterDescription({
  description: '是否把 query 当作正则表达式。',
})

export const workspaceCaseSensitiveParam = parameterDescription({
  description: '是否区分大小写。',
  notes: ['文本模式默认 true。'],
})

export const workspaceMaxResultsParam = parameterDescription({
  description: '最多返回的命中条数。',
  notes: ['最大 500。'],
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
  '按路径发现/正文搜索 -> 元数据检查/有界读取 -> 目标解析 -> 证据构建渐进执行；不要跳到整文件读取。',
  '路径发现和正文搜索只负责定位候选；元数据检查只取轻量 metadata；有界读取必须有 range/maxBytes/maxChars 上界。',
  '目标解析把目标变成带 revision 的稳定引用；证据构建负责目标附近上下文、revision、citation 与 EvidencePack。',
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

/**
 * 编辑操作判别联合 —— 直接复用 @velaros/workspace 的单一事实来源
 * （editOperationUnion）。这样消费端与内核包不会出现 schema 漂移：
 * insert_around_symbol、looseObject 透传、字段说明都来自同一处定义。
 */
export const WorkspaceEditOperationSchema = editOperationUnion

export type WorkspaceEditOperationInput = z.infer<typeof WorkspaceEditOperationSchema>

/**
 * 单个编辑 intent —— 直接复用 @velaros/workspace 的 editIntentSchema：
 * 它带有 superRefine 守卫（targetId 缺失时校验 operation.path / oldText）和 typed constraints，
 * 与内核包共用同一份校验语义，零 token 成本（refinement 不进 JSON schema）。
 */
export const WorkspacePrepareEditOperationItemSchema = editIntentSchema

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
  metadata: z.record(z.string(), z.unknown()).optional().describe(
    parameterDescription({
      description: '调用方附加到事务的元数据。',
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
    .array(postconditionSchema)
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
    case 'replace_symbol':
    case 'insert_around_symbol':
    case 'insert_before_symbol':
    case 'insert_after_symbol':
      return [operation.path]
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
// commit_edit 默认校验器解析与收尾检查常量直接复用 @velaros/workspace 单一事实来源，
// 避免 App 侧与内核包对 Prettier/ESLint 收尾策略 / 无默认校验器哨兵产生漂移。
export {
  CommitEditFinalizerCheckIds,
  CommitEditNoDefaultValidatorCheck,
  resolveCommitValidationChecks,
} from '@velaros/workspace'

export interface CommitEditPreparedGroup {
  groupId: string
  operations: WorkspaceCommitEditInput['operations']
  tx: PreparedTransaction
  validation: ValidationResult
  fix?: FixResult
}

export const workspaceTrustParam = parameterDescription({
  description: '输入信任标签，用于密钥脱敏判定。',
  usage: ['形如 { source: "user"|"workspace"|"tool"|"external"|"system", trust: "trusted"|"untrusted" }。'],
  notes: ['省略时按工作区默认（项目内容不可信）处理。'],
})

export interface WorkspaceReadPathsInput {
  paths: string[]
  range?: { startLine?: number; endLine?: number }
  maxBytes?: number
  maxChars?: number
  baseRevisions?: Record<string, string>
  trust?: Record<string, unknown>
}

/**
 * 读取多个工作区路径并聚合为 { rootPath, count, files }。read 工具与 run_batch 的
 * read 任务共用这一处实现，避免两份 paths→Promise.all(kernel.read) 聚合逻辑漂移
 * （包括 trust 透传到密钥脱敏）。
 */
export async function readWorkspacePaths(
  kernel: WorkspaceKernel,
  rootPath: string,
  input: WorkspaceReadPathsInput
) {
  const files = await Promise.all(
    input.paths.map((path) =>
      kernel.read({
        path,
        range: input.range,
        maxBytes: input.maxBytes,
        maxChars: input.maxChars,
        baseRevision: input.baseRevisions?.[path],
        trust: input.trust as TrustLabel | undefined,
      })
    )
  )
  return { rootPath, count: files.length, files }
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

/**
 * 统一的工具执行包装：捕获 kernel 抛出的异常并转成模型可读的结构化错误结果
 * （buildToolErrorResult），避免 status/symbols/resolve_target/build_evidence/diff/
 * rollback/search/list_files/run_batch 这些工具裸 throw、把内部栈直接抛给执行框架。
 * 中止信号（AbortError）应在调用本包装前用 throwIfAborted() 处理，让其按取消语义向上传播。
 */
export async function runWorkspaceTool<T>(
  action: string,
  run: () => Promise<T> | T,
  extra: Record<string, any> = {}
): Promise<T | ReturnType<typeof buildToolErrorResult>> {
  try {
    return await run()
  } catch (error) {
    return buildToolErrorResult(action, error, extra)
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
  switch (operation.type) {
    case 'delete_file':
      return '包含删除文件操作'
    case 'rename_file':
      return '包含重命名文件操作'
    case 'create_file':
      return operation.overwrite ? '包含覆盖式创建文件操作' : null
    case 'custom':
      return '包含 custom 扩展编辑操作'
    default:
      return null
  }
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
