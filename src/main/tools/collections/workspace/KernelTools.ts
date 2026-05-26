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
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './Helpers'
import { codingToolHelper } from './Tool'
import { attachSystemToolSuggestion } from './ToolRequirements'
import type { VelaTool } from './Types'

const wsTool = WorkspaceKernelToolNames

const BASE_REVISION_MISMATCH_AGENT_HINT =
  ' 提示：请重新通过「读文件」能力获取内容并限定 range/maxBytes 等上界，再基于本次返回的 snapshot.revision 准备新的编辑事务（勿沿用过期 revision）。'

function augmentRevisionMismatchMessage(error: unknown): void {
  if (!(error instanceof WorkspaceError) || error.reason !== 'BASE_REVISION_MISMATCH') {
    return
  }
  error.message = `${error.message}${BASE_REVISION_MISMATCH_AGENT_HINT}`
  error.suggestedNextAction ??=
    '请重新读取受影响路径，并用最新的 baseRevision 重建编辑事务准备步骤。'
}

const PREPARE_EDIT_TEXT_SNAPSHOT_HINT_ZH = ` 说明：若缺少文本快照，多为路径/targetId 未解析到可读文件，或对话里上一份「读文件」已被历史消毒替换为 stale:true 占位；请先 ${wsTool.read}（带界）取得正文与 revision，再调用本工具。`

const MODEL_PREFLIGHT_CONFIRM_FIELD = 'confirmRisk'

type ModelPreflightSeverity = 'notice' | 'caution' | 'danger'

interface ModelPreflightAdvisory {
  code: string
  severity: ModelPreflightSeverity
  message: string
  paths?: string[]
  suggestions?: string[]
}

function buildModelPreflightResult(action: string, advisories: ModelPreflightAdvisory[]) {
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

function uniqueValues(values: Array<LooseOptional<string>>): string[] {
  return [
    ...new Set(
      values.filter((value): value is string => !!value?.trim()).map((value) => value.trim())
    ),
  ]
}

const WorkspaceRiskyPathPatterns = [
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

function normalizeToolPath(pathValue: LooseOptional<string>): string {
  return pathValue?.trim().replace(/\\/g, '/').replace(/^\.\//, '') ?? ''
}

function riskyPathAdvisories(
  paths: Array<LooseOptional<string>>,
  purpose: string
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
            message: `${purpose} 涉及${rule.label}，请确认这是任务所需，而不是范围过宽或未排除目录导致。`,
            paths: matches,
            suggestions: [
              `若非必要，请排除：${rule.excludeHints.join(' / ')}`,
              `若必要，请带 ${MODEL_PREFLIGHT_CONFIRM_FIELD}:true 重试。`,
            ],
          } satisfies ModelPreflightAdvisory,
        ]
  })
}

interface ToolDescriptionSpec {
  purpose: string
  useWhen: string[]
  doNotUseWhen: string[]
  protocol?: string[]
  howToUse: string[]
  examples: string[]
  notes?: string[]
}

function toolDescription(spec: ToolDescriptionSpec): string {
  const section = (title: string, items: string[]) =>
    `${title}：\n${items.map((item) => `- ${item}`).join('\n')}`

  return [
    `用途：${spec.purpose}`,
    section('适合', spec.useWhen),
    section('不适合/禁止', spec.doNotUseWhen),
    ...(spec.protocol && !spec.protocol.isEmpty ? [section('强制流程', spec.protocol)] : []),
    section('用法', spec.howToUse),
    section('示例', spec.examples),
    ...(spec.notes && !spec.notes.isEmpty ? [section('注意', spec.notes)] : []),
  ].join('\n\n')
}

const WorkspaceInspectEvidenceProtocol = [
  `按 list_files/search -> file_stat/read(bounded) -> resolve_target -> build_evidence 渐进执行；不要跳到整文件读取。`,
  `${wsTool.listFiles}/${wsTool.search} 只负责定位候选；${wsTool.stat} 只取轻量 metadata；${wsTool.read} 必须有 range/maxBytes/maxChars 上界。`,
  `${wsTool.resolveTarget} 把目标变成带 revision 的 targetId；${wsTool.buildEvidence} 负责目标附近上下文、revision、citation 与 EvidencePack。`,
  '证据不足、低置信或互相矛盾时，改写 query、收窄 filter、读取邻近 bounded range 后再回答或编辑。',
]

const WorkspaceReadCapability = {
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

const WorkspaceTransactionPrepareCapability = {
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

const WorkspaceTransactionAmendCapability = {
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

const WorkspaceTransactionApplyCapability = {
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

const WorkspaceTransactionCommitCapability = {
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

const WorkspaceTransactionRollbackCapability = {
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

const WorkspaceTransactionValidateCapability = {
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

const WorkspaceTransactionInspectCapability = {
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

const WorkspaceTransactionBatchCapability = {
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
function augmentPrepareEditSnapshotHints(error: unknown): void {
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

type Ctx = Parameters<VelaTool<Record<string, never>>['execute']>[1]

async function requireKernel(ctx: Ctx) {
  return ctx.workspace.kernel()
}

// ---------------------------------------------------------------------------
// Read / inspect tools
// ---------------------------------------------------------------------------

/** velaros_workspace_status */
const workspaceStatus: VelaTool<Record<string, never>> = {
  description: toolDescription({
    purpose:
      '返回当前工作区内核状态，包括 root、事务数、target 数、活跃文件锁、插件、适配器和校验器。',
    useWhen: [
      '需要确认当前活跃工作区、内核是否初始化、插件/校验器/适配器是否加载。',
      '需要排查是否存在活跃文件锁或未清理的事务计数。',
    ],
    doNotUseWhen: [
      '不要用它读取文件内容、查看 diff 或修改文件。',
      '不要把返回值当作持续订阅；它只是调用瞬间的状态快照。',
    ],
    howToUse: [
      '无参数调用。根据返回的 locks、transactions、plugins 等字段决定下一步排查或编辑动作。',
    ],
    examples: ['检查当前 root 与 locks，确认同一路径是否正被某个 apply/rollback 短暂持锁。'],
  }),
  schema: z.object({}),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.status()
  },
}

/** velaros_workspace_read — single canonical read tool (one file or batch). */
const workspaceRead: VelaTool<{
  cwd?: string
  path?: string
  paths?: string[]
  range?: { startLine?: number; endLine?: number; startOffset?: number; endOffset?: number }
  baseRevision?: string
  maxBytes?: number
  maxChars?: number
}> = {
  description: toolDescription({
    purpose:
      '读取工作区内文本快照，并返回 content、path、range 与 snapshot.revision，供后续编辑按版本锚定。',
    useWhen: [
      '编辑前需要查看文件正文或取得最新 revision。',
      '收到 BASE_REVISION_MISMATCH、stale:true 占位或怀疑文件已被其他线程改动时，需要重新读取。',
      '需要批量读取少量文件，且这些文件可以共用同一个 range/max 上界。',
    ],
    doNotUseWhen: [
      '禁止无界读取；必须提供 range.endLine、maxBytes 或 maxChars。',
      `不要用它按文件名/目录名发现路径；改用 ${wsTool.listFiles}。`,
      '不要读取二进制文件或巨大日志的整文件内容；先用 range/max 限制。',
      '不要沿用对话历史里 stale:true 的旧正文准备编辑。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    howToUse: [
      'path 与 paths 必须且只能二选一；path 读单文件，paths 批量读。',
      '单文件读取可传 baseRevision 做版本校验；批量读取不能传 baseRevision。',
      '大文件优先用 range 限定行号，再用 maxChars/maxBytes 兜底。',
    ],
    examples: [
      '读单文件前 120 行：path="src/app.ts", range={ startLine:1, endLine:120 }, maxChars=50000。',
      'revision 不一致后：重新读取同一路径并用返回的新 snapshot.revision 准备下一次编辑。',
    ],
  }),
  schema: z
    .object({
      cwd: z
        .string()
        .optional()
        .describe(
          '可选：当前工作区根下的子目录；指向其它项目时会先请求进入/切换目标工作区，不会跨 root 直接读写'
        ),
      path: z.string().min(1).optional().describe('读单文件时的相对路径'),
      paths: z
        .array(z.string().min(1))
        .min(1)
        .max(20)
        .optional()
        .describe('批量相对路径；与 path 互斥'),
      range: z
        .object({
          startLine: optionalReadStartLine('可选，起始行（从 1 计）'),
          endLine: optionalReadEndLine('可选，结束行（从 1 计）'),
          startOffset: z.number().int().optional(),
          endOffset: z.number().int().optional(),
        })
        .optional(),
      baseRevision: z
        .string()
        .optional()
        .describe('期望的文件 revision（仅单文件读取）；若磁盘已变更则校验失败'),
      maxBytes: z
        .number()
        .int()
        .positive()
        .max(5 * 1024 * 1024)
        .optional()
        .describe('按行截取后的 UTF-8 字节上限'),
      maxChars: optionalReadMaxChars(
        500_000,
        '字符上限（内部按 maxBytes 落实）；大文件请显式设置，禁止无界读取'
      ),
    })
    .superRefine((value, ctx) => {
      const hasPath = !!value.path?.trim()
      const hasPaths = !!value.paths && !value.paths.isEmpty
      if (hasPath === hasPaths) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['path'],
          message: '必须且只能提供 path 或 paths 其中之一',
        })
      }
      if (hasPaths && value.baseRevision) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['baseRevision'],
          message: 'baseRevision 仅在读取单个 path 时可用',
        })
      }
      const endLine = value.range?.endLine
      if (
        isNumber(value.range?.startLine) &&
        isNumber(endLine) &&
        value.range.startLine > endLine
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['range', 'endLine'],
          message: ToolInputBoundMessages.lineRangeOrder,
        })
      }
      const hasBound = isNumber(endLine) || isNumber(value.maxBytes) || isNumber(value.maxChars)
      if (!hasBound) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxBytes'],
          message: '必须提供 range.endLine 和/或 maxBytes、maxChars，禁止无界返回',
        })
      }
    }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const maxBytes = input.maxBytes ?? input.maxChars
    const range = input.range
    try {
      const readOne = async () => {
        const kernel = await requireKernel(ctx)
        if (input.paths && !input.paths.isEmpty) {
          const files = await Promise.all(
            input.paths.map((path) =>
              kernel.read({
                path,
                range,
                maxBytes,
              })
            )
          )
          return {
            rootPath: ctx.workspace.getRootPath(),
            count: files.length,
            files,
          }
        }
        return kernel.read({
          path: input.path!,
          range,
          maxBytes,
          baseRevision: input.baseRevision,
        })
      }
      return await runWithDirectory(ctx, input.cwd, readOne)
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      return buildToolErrorResult(wsTool.read, error, {
        path: toOptional(input.path),
        paths: toOptional(input.paths),
      })
    }
  },
}

/** velaros_workspace_file_stat */
const workspaceFileStat: VelaTool<{
  cwd?: string
  path: string
}> = {
  description: toolDescription({
    purpose:
      '读取单个工作区路径的轻量元信息，不返回正文：类型、大小、可用行数、revision 与建议的有界读取范围。',
    useWhen: [
      `未知文件大小、类型或 revision 时，先用它判断下一步是否需要 ${wsTool.read}。`,
      '需要在 list/search 命中后快速确认目标是否可读、是否二进制或是否适合按行读取。',
    ],
    doNotUseWhen: [
      '不要用它获取正文内容；需要文本时继续调用有界 read。',
      `不要用它做正文搜索；需要定位候选片段时用 ${wsTool.search}。`,
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    howToUse: [
      '传入相对 path。返回 recommendedRead 时，可把其中的 range 作为后续 read 的起点。',
    ],
    examples: ['先检查 src/app.ts 的 sizeBytes、lineCount、revision，再决定读取哪一段。'],
  }),
  schema: z.object({
    cwd: z
      .string()
      .optional()
      .describe(
        '可选：当前工作区根下的子目录；指向其它项目时会先请求进入/切换目标工作区，不会跨 root 直接读写'
      ),
    path: z.string().min(1).describe('要检查的工作区相对路径'),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    try {
      return await runWithDirectory(ctx, input.cwd, async () => {
        const kernel = await requireKernel(ctx)
        return kernel.stat({ path: input.path })
      })
    } catch (error) {
      return buildToolErrorResult(wsTool.stat, error, { path: input.path })
    }
  },
}

const WorkspaceSearchExcludePresetIds = [
  'vcs',
  'dependencies',
  'build-output',
  'test-artifacts',
  'common-source-noise',
] as const

type WorkspaceSearchExcludePreset = (typeof WorkspaceSearchExcludePresetIds)[number]

const WorkspaceSearchExcludePresetGlobs: Record<WorkspaceSearchExcludePreset, readonly string[]> = {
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

function resolveWorkspaceSearchExcludes(
  presets: LooseOptional<WorkspaceSearchExcludePreset[]>,
  exclude: LooseOptional<string[]>
): string[] | undefined {
  const values = [
    ...(presets ?? []).flatMap((preset) => WorkspaceSearchExcludePresetGlobs[preset]),
    ...(exclude ?? []),
  ]
  return !values.isEmpty ? [...new Set(values)] : undefined
}

function hasSearchNoiseExclusion(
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

function isBroadWorkspaceScope(pathValue: LooseOptional<string>): boolean {
  const pathText = normalizeToolPath(pathValue)
  return !pathText || pathText === '.'
}

function buildDiscoveryPreflight(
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

interface WorkspaceFileTreeNode {
  name: string
  path: string
  type: 'file' | 'directory'
  children?: WorkspaceFileTreeNode[]
}

function workspaceTreeRootPath(pathValue: LooseOptional<string>): string {
  const normalized = normalizeToolPath(pathValue)
  return normalized || '.'
}

function sortWorkspaceTreeChildren(node: WorkspaceFileTreeNode): void {
  node.children?.sort((left, right) => {
    if (left.type !== right.type) return left.type === 'directory' ? -1 : 1
    return left.name.localeCompare(right.name)
  })
  node.children?.forEach(sortWorkspaceTreeChildren)
}

function buildWorkspaceFileTree(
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
      children: toOptional(entry.type === 'directory' ? [] : undefined),
    }
    parent.children ??= []
    parent.children.push(node)
    if (entry.type === 'directory') directoryByPath.set(normalizedPath, node)
  }

  sortWorkspaceTreeChildren(root)
  return root
}

/** velaros_workspace_search — single canonical content search tool. */
const workspaceSearch: VelaTool<{
  cwd?: string
  query: string
  regex?: boolean
  caseSensitive?: boolean
  maxResults?: number
  glob?: string
  extensions?: string[]
  excludePresets?: WorkspaceSearchExcludePreset[]
  exclude?: string[]
  excludeGitignored?: boolean
  path?: string
  confirmRisk?: boolean
}> = {
  description: toolDescription({
    purpose:
      '只搜索文件正文，返回命中路径、行范围、片段和 revision；底层使用 ripgrep 与工作区内核适配器。',
    useWhen: [
      '需要查找真实出现在源码、配置或文档里的字符串/正则。',
      '需要确认 replace_text/delete_text 的 oldText 是否唯一。',
      '需要用 glob、extensions 或 path 将内容搜索限制在某个子树。',
    ],
    doNotUseWhen: [
      `不要用它按目录名、文件名或路由路径发现文件；改用 ${wsTool.listFiles}。`,
      '不要把 components/pages 这类路径片段当作正文搜索条件，除非文件内容里确实会写出该字面量。',
      '避免在整仓库运行过宽正则；先用 path/glob/extensions/maxResults 收窄。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    howToUse: [
      'query 是正文里的字面量；regex:true 时按正则解释。',
      '用 path 指定相对子树根，用 glob/extensions/excludePresets/exclude 过滤文件集合，用 maxResults 控制返回量。',
      '默认遵守 .gitignore；如需搜索被忽略文件，明确传 excludeGitignored:false，并同时用 path/glob/extensions 收窄范围。',
      'coverage 通常是测试覆盖率生成物，只有在本轮不需要分析覆盖率报告时才用 test-artifacts/common-source-noise 排除。',
      '只有在关闭默认 .gitignore 且宽范围扫描时，才可能返回 needs_model_confirmation；请缩小范围或补排除项后重试。',
      'caseSensitive 控制大小写；不确定时先用较窄 query 搜，再扩大范围。',
    ],
    examples: [
      '查找某个导入来源：query="from \\"@/lib/api\\"", extensions=["ts","tsx"], maxResults=50。',
      '验证唯一旧文本：query="function normalizePath", path="packages/workspace/src", maxResults=10。',
    ],
  }),
  schema: z.object({
    cwd: z
      .string()
      .optional()
      .describe(
        '可选：当前工作区根下的子目录；指向其它项目时会先请求进入/切换目标工作区，不会跨 root 直接读写'
      ),
    query: z
      .string()
      .min(1)
      .describe(
        '在文件内容里匹配的字面量或正则；不是文件系统路径过滤器。按路径或文件名发现请使用路径列出与过滤类能力'
      ),
    regex: z.boolean().optional().describe('为 true 时将 query 当作正则表达式'),
    caseSensitive: z.boolean().optional().describe('是否区分大小写（文本模式默认为 true）'),
    maxResults: z
      .number()
      .int()
      .positive()
      .max(500)
      .optional()
      .describe('全仓库最多返回多少条命中'),
    glob: z.string().optional().describe('Glob 过滤，例如 *.ts、**/*.spec.ts'),
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('只搜这些扩展名，例如 ts、tsx（会转成 **/*.ext 形式的 glob）'),
    excludePresets: z
      .array(z.enum(WorkspaceSearchExcludePresetIds))
      .max(5)
      .optional()
      .describe(
        '常用排除预设，由模型按项目情况选择：vcs=.git，dependencies=node_modules 等依赖目录，build-output=dist/build/out 等构建产物，test-artifacts=coverage/test-results/playwright-report 等测试产物，common-source-noise=上述合集'
      ),
    exclude: z
      .array(z.string().min(1))
      .max(50)
      .optional()
      .describe('额外排除的 glob，例如 **/*.snap 或 fixtures/**；会叠加在默认 .gitignore 排除之后'),
    excludeGitignored: z
      .boolean()
      .optional()
      .describe('是否遵守 .gitignore/git exclude 规则；根目录默认 true，明确 path 子树默认 false'),
    path: z
      .string()
      .optional()
      .describe('相对子树根：只在该目录树下搜正文；仍是内容搜索，不是列目录'),
    confirmRisk: z
      .boolean()
      .optional()
      .describe('风险预检确认：当工具返回 needs_model_confirmation 后，模型确认必须执行时传 true'),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const preflight = buildDiscoveryPreflight(wsTool.search, input)
    if (preflight) return preflight
    const extGlobs = (input.extensions ?? []).map((ext) => `**/*.${ext.replace(/^\./, '')}`)
    const include = [...(input.glob ? [input.glob] : []), ...extGlobs]
    const exclude = resolveWorkspaceSearchExcludes(input.excludePresets, input.exclude)
    return runWithDirectory(ctx, input.cwd, async () => {
      const kernel = await requireKernel(ctx)
      const result = await kernel.search({
        query: input.query,
        regex: input.regex,
        maxResults: input.maxResults,
        include: !include.isEmpty ? include : undefined,
        exclude,
        excludeGitignored: input.excludeGitignored,
        root: input.path,
        caseSensitive: input.caseSensitive,
      })
      const decorated = attachSystemToolSuggestion(result, ctx)
      return decorated.truncated
        ? {
            ...decorated,
            hint: '结果已截断（触达条数上限）；请收窄 glob/path/extensions 或增大 maxResults，优先缩小范围再分页手工搜。',
          }
        : decorated
    })
  },
}

/** velaros_workspace_list_files — list directory entries or discover paths by name/glob/extension. */
const workspaceListFiles: VelaTool<{
  cwd?: string
  path?: string
  recursive?: boolean
  maxDepth?: number
  limit: number
  query?: string
  glob?: string
  extensions?: string[]
  include?: string[]
  excludePresets?: WorkspaceSearchExcludePreset[]
  exclude?: string[]
  excludeGitignored?: boolean
  view?: 'flat' | 'tree'
  entryTypes?: Array<'file' | 'directory'>
  pathMatchMode?: 'contains' | 'exact' | 'fuzzy'
  confirmRisk?: boolean
}> = {
  description: toolDescription({
    purpose: '在工作区根下列目录，或按路径/文件名/目录名/glob/扩展名发现文件与目录。',
    useWhen: [
      '需要找文件、目录、路由路径或某类扩展名文件。',
      '需要列出某个目录的直接子项或有限深度子树。',
      '内容搜索找不到路径形关键词时，需要改按路径发现。',
    ],
    doNotUseWhen: [
      `不要用它搜索文件正文；改用 ${wsTool.search}。`,
      '不要递归遍历时省略 limit；使用 query、glob 或 extensions 时必须提供 maxDepth。',
      '不要假设默认深度能到达深层目录；maxDepth 要覆盖目标路径深度。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    howToUse: [
      '不带 query/glob/extensions 时是列目录模式；path 默认 "."，recursive/maxDepth 控制遍历。',
      '带 query/glob/extensions 时是发现模式；schema 要求提供 maxDepth，可用 entryTypes 限定 file/directory。',
      '默认遵守 .gitignore；如果 path 明确指向某个子目录，则默认允许直接进入该子树。',
      'include 用来收窄候选集合，exclude/excludePresets 用来额外排除。',
      'view:"tree" 会把返回结果组织成目录树；默认 view:"flat" 返回扁平路径列表。',
      '用 pathMatchMode 在 contains、exact、fuzzy 间选择路径匹配策略。',
      '只有在关闭默认 .gitignore 且宽范围扫描时，才可能返回 needs_model_confirmation；请缩小范围或补排除项后重试。',
    ],
    examples: [
      '找 pages 目录：query="pages", entryTypes=["directory"], maxDepth=10, limit=50。',
      '找测试文件：glob="**/*.test.ts", maxDepth=12, limit=100。',
    ],
  }),
  schema: z
    .object({
      cwd: z.string().optional(),
      path: z.string().optional().describe('相对工作区根的起点目录；默认 "."'),
      recursive: z.boolean().optional(),
      maxDepth: z
        .number()
        .int()
        .positive()
        .max(12)
        .optional()
        .describe(
          '从 path 起算的遍历深度；在使用 query、glob 或 extensions 时必填——嵌套深的仓库通常需要较大深度（常见 ≥8）'
        ),
      limit: requiredResultLimit(500, '最多返回多少条'),
      query: z
        .string()
        .optional()
        .describe(
          '发现模式下的路径/名称子串过滤（需配合 maxDepth）；匹配文件名或路径片段，不搜文件内部正文'
        ),
      glob: z
        .string()
        .min(1)
        .optional()
        .describe('路径发现用 glob，例如 **/pages/**；与其他过滤条件一并使用时需 maxDepth'),
      extensions: z
        .array(z.string().min(1))
        .max(20)
        .optional()
        .describe('扩展名过滤，例如 ts、tsx'),
      include: z
        .array(z.string().min(1))
        .max(50)
        .optional()
        .describe('只包含这些 glob 命中的路径，例如 src/** 或 **/*.test.ts'),
      excludePresets: z
        .array(z.enum(WorkspaceSearchExcludePresetIds))
        .max(5)
        .optional()
        .describe(
          '常用排除预设：vcs、dependencies、build-output、test-artifacts、common-source-noise'
        ),
      exclude: z
        .array(z.string().min(1))
        .max(50)
        .optional()
        .describe('额外排除的 glob，例如 fixtures/**、**/*.snap；会叠加在默认 .gitignore 排除之后'),
      excludeGitignored: z
        .boolean()
        .optional()
        .describe(
          '是否遵守 .gitignore/git exclude 规则；根目录默认 true，明确 path 子树默认 false'
        ),
      view: z
        .enum(['flat', 'tree'])
        .optional()
        .describe('返回形态：flat 为扁平 entries，tree 为目录树结构；默认 flat'),
      entryTypes: z
        .array(z.enum(['file', 'directory']))
        .max(2)
        .optional()
        .describe('路径搜索时要返回的类型：文件、目录或二者'),
      pathMatchMode: z
        .enum(['contains', 'exact', 'fuzzy'])
        .optional()
        .describe('路径匹配方式：包含、精确或模糊'),
      confirmRisk: z
        .boolean()
        .optional()
        .describe(
          '风险预检确认：当工具返回 needs_model_confirmation 后，模型确认必须执行时传 true'
        ),
    })
    .superRefine(refineRecursiveTraversalInput)
    .superRefine((value, ctx) => {
      const hasFilters = !!(value.query?.trim() || value.glob?.trim() || value.extensions?.length)
      if (hasFilters && !isNumber(value.maxDepth)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxDepth'],
          message: '使用 query、glob 或 extensions 过滤时必须提供 maxDepth',
        })
      }
    }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const hasFilters = !!(input.query?.trim() || input.glob?.trim() || input.extensions?.length)
    const preflight = buildDiscoveryPreflight(wsTool.listFiles, {
      ...input,
      recursive: input.recursive || hasFilters,
    })
    if (preflight) return preflight
    const exclude = resolveWorkspaceSearchExcludes(input.excludePresets, input.exclude)
    const view = input.view ?? 'flat'

    return runWithDirectory(ctx, input.cwd, async () => {
      if (hasFilters) {
        const {
          confirmRisk: _confirmRisk,
          cwd: _cwd,
          exclude: _exclude,
          excludePresets: _excludePresets,
          limit: _limit,
          maxDepth: _maxDepth,
          recursive: _recursive,
          view: _view,
          ...discoveryInput
        } = input
        const entries = await ctx.workspace.findFiles({
          ...discoveryInput,
          exclude,
          limit: input.limit * 8,
          maxDepth: input.maxDepth ?? 12,
        })
        const mapped = entries.map((entry) => ({ path: entry.path, type: entry.type }))
        const { results, truncated } = codingToolHelper.limitResults(mapped, 20)
        return {
          rootPath: ctx.workspace.getRootPath(),
          mode: 'find' as const,
          view,
          count: entries.length,
          truncated,
          ...(view === 'tree'
            ? { tree: buildWorkspaceFileTree(results, input.path) }
            : { entries: results }),
        }
      }

      const entriesWithSentinel = await ctx.workspace.listFiles({
        path: input.path,
        include: input.include,
        exclude,
        excludeGitignored: input.excludeGitignored,
        recursive: input.recursive,
        maxDepth: input.maxDepth,
        limit: input.limit + 1,
      })
      const truncated = entriesWithSentinel.length > input.limit
      const slice = truncated ? entriesWithSentinel.slice(0, input.limit) : entriesWithSentinel
      return {
        rootPath: ctx.workspace.getRootPath(),
        mode: 'list' as const,
        view,
        count: slice.length,
        truncated,
        ...(view === 'tree'
          ? { tree: buildWorkspaceFileTree(slice, input.path) }
          : { entries: slice.map((entry) => ({ path: entry.path, type: entry.type })) }),
      }
    })
  },
}

/** velaros_workspace_symbols */
const workspaceSymbols: VelaTool<{ path: string }> = {
  description: toolDescription({
    purpose: '列出单个文件中由适配器抽取的代码符号，例如函数、类、变量、类型等。',
    useWhen: [
      '准备按符号名定位、替换或插入代码，需要先确认 name/kind/container。',
      '需要在多个同名符号中选择正确的容器或类型。',
    ],
    doNotUseWhen: [
      `不要用它搜索任意正文或跨文件查找；正文用 ${wsTool.search}，路径用 ${wsTool.listFiles}。`,
      `不要假设所有语言/文件都有适配器符号；无符号时改用 ${wsTool.read}、${wsTool.search} 或 ${wsTool.resolveTarget} 的文本锚点。`,
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    howToUse: [
      `传入相对工作区根的 path。根据返回的符号信息再调用 ${wsTool.resolveTarget} 或 ${wsTool.prepareEdit} 的符号类 operation。`,
    ],
    examples: [
      '在修改 parseConfig 前，先对 path="src/config.ts" 列符号，确认 parseConfig 的 kind 与 container。',
    ],
  }),
  schema: z.object({
    path: z.string().min(1).describe('相对工作区根的文件路径'),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.listSymbols(input.path)
  },
}

/** velaros_workspace_resolve_target */
const workspaceResolveTarget: VelaTool<{
  path: string
  target?: {
    symbol?: { name: string; kind?: string; container?: string }
    range?: { startLine?: number; endLine?: number }
    text?: string
  }
  expectedMatches?: number
}> = {
  description: toolDescription({
    purpose: '把符号名、行范围或文本锚点解析成带版本的 targetId，用于后续证据收集和编辑事务。',
    useWhen: [
      '需要把用户描述的函数、类、片段或行范围变成稳定可引用目标。',
      '准备做符号级编辑、目标附近插入，或构建 EvidencePack。',
      '已知同文件可能被其他线程同时修改，并且能用符号/文本锚点表达目标时，用它减少裸行号漂移风险。',
    ],
    doNotUseWhen: [
      `不要用它发现文件路径或搜索正文全集；先用 ${wsTool.listFiles} 或 ${wsTool.search}。`,
      '不要在文件 revision 已变化后继续沿用旧 targetId；先 read 或重新 resolve。',
      '不要在有明确符号/唯一文本锚点时，为同文件并发场景选择裸行范围作为首选。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    howToUse: [
      '传 path，并在 target 里提供 symbol、range 或 text；expectedMatches 可要求唯一或指定匹配数。',
      `将返回的 targetId 传给 ${wsTool.buildEvidence} 或 ${wsTool.prepareEdit}.operations[].targetId。`,
      '如果 expectedMatches 失败，先缩小 target 或重新读取上下文。',
    ],
    examples: [
      '按符号定位：target={ symbol:{ name:"runWithLease", kind:"function" } }, expectedMatches=1。',
      '按唯一文本锚点定位：target={ text:"const WorkspaceReadCapability =" }, expectedMatches=1。',
    ],
  }),
  schema: z.object({
    path: z.string().min(1).describe('相对工作区根的文件路径'),
    target: z
      .object({
        symbol: z
          .object({
            name: z.string(),
            kind: z.string().optional(),
            container: z.string().optional(),
          })
          .optional(),
        range: z
          .object({
            startLine: z.number().int().optional(),
            endLine: z.number().int().optional(),
          })
          .optional(),
        text: z.string().optional(),
      })
      .optional(),
    expectedMatches: z.number().int().optional(),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.resolveTarget(input)
  },
}

/** velaros_workspace_build_evidence */
const workspaceBuildEvidence: VelaTool<{
  cwd?: string
  task?: {
    description?: string
    goal?: string
    userConstraints?: string[]
    successCriteria?: string[]
    riskLevel?: string
  }
  target?: {
    targetId?: string
    path?: string
    baseRevision?: string
    range?: { startLine: number; endLine: number }
  }
  include?: {
    currentWindow?: boolean
    windowLinesBefore?: number
    windowLinesAfter?: number
  }
  editScope?: {
    allowedFiles?: string[]
    forbiddenFiles?: string[]
    maxChangedFiles?: number
    maxChangedLines?: number
    allowFullFileRewrite?: boolean
  }
  metadata?: Record<string, unknown>
}> = {
  description: toolDescription({
    purpose:
      '在 list/search/read/resolve_target 之后构建紧凑 EvidencePack；用 targetId 或 path+range 搭配 include.currentWindow 捕获目标附近上下文、revision 与 citation。',
    useWhen: [
      `准备复杂补丁，需要比单次 ${wsTool.read} 更聚焦且可追溯的目标上下文。`,
      '需要把目标窗口、上下文窗口、revision、citation 打成一个证据包供后续编辑引用。',
      `希望把证据包 id 传入 ${wsTool.prepareEdit}，帮助补丁策略选择正确范围。`,
    ],
    doNotUseWhen: [
      `不要把它当作完整文件读取；需要正文细节时仍用 ${wsTool.read}。`,
      '简单一两行、上下文已足够明确的改动不必强制构建证据包。',
      '不要传过宽 editScope 让证据包变成低信号上下文。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    howToUse: [
      `优先传 ${wsTool.resolveTarget} 返回的 targetId；没有 targetId 时传 path+range。`,
      'include.currentWindow=true 会读取目标前后窗口；windowLinesBefore/windowLinesAfter 控制窗口大小。',
      'editScope.allowedFiles/forbiddenFiles 限定编辑范围，不用于扩大上下文读取。',
      `把返回的 evidenceId 传给 ${wsTool.prepareEdit}.evidenceId。`,
    ],
    examples: [
      '替换函数实现前：target={ targetId }, include={ currentWindow:true, windowLinesBefore:8, windowLinesAfter:12 }。',
    ],
  }),
  schema: z.object({
    cwd: z.string().optional(),
    task: z
      .object({
        description: z.string().optional(),
        goal: z.string().optional(),
        userConstraints: z.array(z.string()).optional(),
        successCriteria: z.array(z.string()).optional(),
        riskLevel: z.string().optional(),
      })
      .optional(),
    target: z
      .object({
        targetId: z.string().optional(),
        path: z.string().optional(),
        baseRevision: z.string().optional(),
        range: z
          .object({
            startLine: z.number().int().positive(),
            endLine: z.number().int().positive(),
          })
          .optional(),
      })
      .optional(),
    include: z
      .object({
        currentWindow: z.boolean().optional(),
        windowLinesBefore: z.number().int().min(0).max(200).optional(),
        windowLinesAfter: z.number().int().min(0).max(200).optional(),
      })
      .optional(),
    editScope: z
      .object({
        allowedFiles: z.array(z.string()).optional(),
        forbiddenFiles: z.array(z.string()).optional(),
        maxChangedFiles: z.number().int().positive().optional(),
        maxChangedLines: z.number().int().positive().optional(),
        allowFullFileRewrite: z.boolean().optional(),
      })
      .optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const { cwd, ...evidenceInput } = input
    return runWithDirectory(ctx, cwd, async () => {
      const kernel = await requireKernel(ctx)
      return kernel.buildEvidencePack(evidenceInput as BuildEvidencePackInput)
    })
  },
}

// ---------------------------------------------------------------------------
// Mutation tools — require workspace authorisation
// ---------------------------------------------------------------------------

const WorkspaceSymbolSelectorSchema = z
  .object({
    kind: z.string().optional().describe('符号类型，例如 function、class、method、interface'),
    name: z.string().min(1).describe('符号名'),
    container: z.string().optional().describe('可选容器名，例如类名'),
  })
  .describe(
    `符号选择器；更稳的方式是先 ${wsTool.resolveTarget}，再把 targetId 放到 operations[].targetId`
  )

const WorkspaceEditOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('replace_text'),
    path: z.string().optional().describe('目标文件；未提供 targetId 时必填'),
    oldText: z.string().optional().describe('要替换的唯一旧文本；未提供 targetId/range 时必填'),
    newText: z.string().describe('替换后的文本'),
    anchors: z
      .object({
        before: z.string().optional(),
        after: z.string().optional(),
        mustContain: z.array(z.string()).optional(),
      })
      .optional()
      .describe('可选锚点约束，用于降低旧文本误命中的风险'),
  }),
  z.object({
    type: z.literal('delete_text'),
    path: z.string().optional().describe('目标文件；未提供 targetId 时必填'),
    oldText: z.string().optional().describe('要删除的唯一旧文本；未提供 targetId/range 时必填'),
  }),
  z.object({
    type: z.literal('insert_text'),
    path: z
      .string()
      .optional()
      .describe('目标文件；通常需要配合 operations[].targetId 提供插入 range'),
    position: z.enum(['before', 'after']).describe('插入到 target range 前或后'),
    text: z.string().describe('要插入的文本'),
  }),
  z.object({
    type: z.literal('insert_text_at_anchor'),
    path: z.string().min(1).describe('目标文件'),
    anchorText: z.string().min(1).describe('唯一锚点文本'),
    position: z.enum(['before', 'after']).describe('插入到 anchorText 前或后'),
    text: z.string().describe('要插入的文本'),
    expectedMatches: z.number().int().positive().optional().describe('期望锚点命中次数，默认 1'),
    skipIfAlreadyPresent: z.boolean().optional().describe('文本已存在时跳过'),
  }),
  z.object({
    type: z.literal('append_text'),
    path: z.string().min(1).describe('目标文件'),
    text: z.string().describe('追加文本'),
    skipIfAlreadyPresent: z.boolean().optional().describe('文本已存在时跳过'),
  }),
  z.object({
    type: z.literal('prepend_text'),
    path: z.string().min(1).describe('目标文件'),
    text: z.string().describe('前置文本'),
    skipIfAlreadyPresent: z.boolean().optional().describe('文本已存在时跳过'),
  }),
  z.object({
    type: z.literal('create_file'),
    path: z.string().min(1).describe('要创建的文件路径'),
    content: z.string().describe('文件内容'),
    overwrite: z
      .boolean()
      .optional()
      .describe('是否允许覆盖已有文件；普通文本修改不要用 create_file overwrite'),
  }),
  z.object({
    type: z.literal('delete_file'),
    path: z.string().min(1).describe('要删除的文件路径'),
  }),
  z.object({
    type: z.literal('rename_file'),
    from: z.string().min(1).describe('原文件路径'),
    to: z.string().min(1).describe('新文件路径'),
  }),
  z.object({
    type: z.literal('replace_symbol'),
    symbol: WorkspaceSymbolSelectorSchema.optional(),
    replacement: z.string().describe('替换后的完整符号或函数体文本'),
    mode: z
      .enum(['whole', 'body'])
      .optional()
      .describe('whole 替换整个符号；body 仅替换函数/方法体'),
  }),
  z.object({
    type: z.literal('insert_before_symbol'),
    symbol: WorkspaceSymbolSelectorSchema.optional(),
    text: z.string().describe('插入到符号前的文本'),
  }),
  z.object({
    type: z.literal('insert_after_symbol'),
    symbol: WorkspaceSymbolSelectorSchema.optional(),
    text: z.string().describe('插入到符号后的文本'),
  }),
  z.object({
    type: z.literal('add_import'),
    path: z.string().optional().describe('目标 JS/TS 文件；未提供 targetId 时必填'),
    importStatement: z.string().optional().describe('完整 import 语句'),
    module: z.string().optional().describe('模块路径，例如 ./auth'),
    named: z.array(z.string()).optional().describe('命名导入列表'),
    defaultImport: z.string().optional().describe('默认导入名'),
    namespaceImport: z.string().optional().describe('命名空间导入名'),
    sideEffectOnly: z.boolean().optional().describe('是否为 side-effect import'),
    dedupe: z.boolean().optional().describe('是否去重；默认去重'),
  }),
  z.object({
    type: z.literal('remove_import'),
    path: z.string().optional().describe('目标 JS/TS 文件；未提供 targetId 时必填'),
    importStatement: z.string().optional().describe('完整 import 语句'),
    moduleSpecifier: z.string().optional().describe('要移除的模块 specifier'),
    module: z.string().optional().describe('moduleSpecifier 的别名'),
    name: z.string().optional().describe('要移除的命名导入'),
  }),
  z.object({
    type: z.literal('json_patch'),
    path: z.string().optional().describe('目标 JSON 文件；未提供 targetId 时必填'),
    patches: z
      .array(
        z.object({
          op: z.enum(['add', 'remove', 'replace']),
          path: z.string().describe('JSON Pointer，例如 /enabled'),
          value: z.unknown().optional(),
        })
      )
      .min(1)
      .describe('JSON Patch 操作列表'),
  }),
  z.object({
    type: z.literal('custom'),
    adapterId: z
      .string()
      .optional()
      .describe('目标 adapter/strategy id；只有注册了扩展处理器时才使用'),
    payload: z.unknown().describe('扩展处理器私有 payload；不是内置通用编辑方式'),
  }),
])

type WorkspaceEditOperationInput = z.infer<typeof WorkspaceEditOperationSchema>

const WorkspacePrepareEditOperationItemSchema = z.object({
  operation: WorkspaceEditOperationSchema.describe('具体编辑操作对象；按 type 选择对应字段'),
  targetId: z.string().optional().describe('由符号解析目标定位得到的 targetId'),
  constraints: z.record(z.string(), z.unknown()).optional(),
  reason: z.string().optional(),
})

const WorkspacePrepareEditSchema = z.object({
  operations: z.array(WorkspacePrepareEditOperationItemSchema).min(1),
  evidenceId: z.string().optional(),
  baseRevision: z
    .string()
    .optional()
    .describe(
      '期望的文件 revision（来自最近一次带版本快照的读文件）；若磁盘已变更则拒绝并返回 BASE_REVISION_MISMATCH'
    ),
  dryRun: z.boolean().optional().default(false),
  cwd: z
    .string()
    .optional()
    .describe(
      '可选：当前工作区根下的子目录；指向其它项目时会先请求进入/切换目标工作区，不会跨 root 直接读写'
    ),
  confirmRisk: z
    .boolean()
    .optional()
    .describe('风险预检确认：当工具返回 needs_model_confirmation 后，模型确认必须执行时传 true'),
})

type WorkspacePrepareEditInput = z.infer<typeof WorkspacePrepareEditSchema>

const WorkspaceAmendEditSchema = z.object({
  transactionId: z.string().min(1).describe('要修补的已准备事务 ID'),
  operations: z
    .array(WorkspacePrepareEditOperationItemSchema)
    .min(1)
    .describe('追加到该事务上的一个或多个修补操作'),
  evidenceId: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  confirmRisk: z
    .boolean()
    .optional()
    .describe('风险预检确认：当工具返回 needs_model_confirmation 后，模型确认必须执行时传 true'),
})

type WorkspaceAmendEditInput = z.infer<typeof WorkspaceAmendEditSchema>

const WorkspaceCommitEditSchema = WorkspacePrepareEditSchema.omit({ dryRun: true }).extend({
  autoApply: z
    .boolean()
    .optional()
    .default(true)
    .describe('校验通过后是否自动应用事务；默认 true。设为 false 时只完成预览与校验，不写盘。'),
  autoFix: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      '校验失败时是否运行本轮校验对应的 fixer，并把可修复问题作为 amendment 合入同一事务；默认 true。Prettier/ESLint 默认视为最终整理，不在 commit_edit 中运行，除非显式放入 checks。'
    ),
  split: z
    .enum(['auto', 'off'])
    .optional()
    .default('auto')
    .describe('大变更/多文件变更是否自动拆成子事务；默认 auto。'),
  checks: z
    .array(z.string().min(1))
    .optional()
    .describe(
      '要运行的注册校验器名称。默认跳过 external.prettier/external.eslint 这类最终整理检查；显式传入时才运行。'
    ),
  postconditions: z
    .array(z.object({ type: z.string(), value: z.unknown() }))
    .optional()
    .describe('额外后置条件检查；会基于事务暂存后的内容执行。'),
})

type WorkspaceCommitEditInput = z.infer<typeof WorkspaceCommitEditSchema>

const WorkspacePrepareEditPresetSchema = z.object({
  path: z.string().min(1).describe('要修改的文件路径。'),
  oldText: z.string().min(1).describe('要替换的唯一旧文本。'),
  newText: z.string().describe('替换后的文本。'),
  baseRevision: z
    .string()
    .optional()
    .describe(`来自最近一次 ${wsTool.read} 的 snapshot.revision。`),
  dryRun: z.boolean().optional().default(false),
  cwd: z.string().optional(),
  reason: z.string().optional(),
  confirmRisk: z.boolean().optional(),
})

type WorkspacePrepareEditPresetInput = z.infer<typeof WorkspacePrepareEditPresetSchema>

const WorkspacePrepareEditGuidedOperationSchema = z.discriminatedUnion('type', [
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

const WorkspacePrepareEditGuidedSchema = z.object({
  edits: z
    .array(WorkspacePrepareEditGuidedOperationSchema)
    .min(1)
    .describe('常用编辑操作列表；需要符号/import/json/custom 等高级操作时切换 direct 或 expert。'),
  baseRevision: z
    .string()
    .optional()
    .describe(`来自最近一次 ${wsTool.read} 的 snapshot.revision。`),
  dryRun: z.boolean().optional().default(false),
  cwd: z.string().optional(),
  confirmRisk: z.boolean().optional(),
})

type WorkspacePrepareEditGuidedInput = z.infer<typeof WorkspacePrepareEditGuidedSchema>

function normalizeWorkspacePrepareEditPreset(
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

function normalizeWorkspacePrepareEditGuided(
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

function editOperationPaths(operation: WorkspaceEditOperationInput): Array<LooseOptional<string>> {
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

function buildEditPreflight(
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

/** velaros_workspace_prepare_edit */
const workspacePrepareEdit: VelaTool<WorkspacePrepareEditInput> = {
  description: toolDescription({
    purpose: `将一项或多项编辑操作暂存为事务并返回完整 diff；本工具不写盘，真正写入由 ${wsTool.applyEdit} 完成。`,
    useWhen: [
      '已经读取到足够上下文和最新 revision，需要生成可审阅的补丁事务。',
      '常规单线程/无已知同文件并发时，选择最贴合语义、最清楚、最容易验证的 operation。',
      '只有当上下文明确知道其他项目线程、session 线程或 team worker 正在/可能同时修改同一文件时，才优先选择排队后更容易安全重放的 operation。',
      '需要先 dryRun:true 查看 diff，或传 evidenceId 提高复杂编辑的定位质量。',
    ],
    doNotUseWhen: [
      '不要把“排队友好”当成所有编辑的默认偏好；如果只有自己在改，按任务语义选最合适的工具即可。',
      '已知同文件并发且存在唯一 oldText、anchorText、符号名或 import 语义时，不要优先使用裸行号/range 这类容易漂移的定位。',
      '不要用 append_text/prepend_text 代替有明确结构位置的代码修改；它们只适合自然追加/前置的文本。',
      `不要使用 stale:true 占位或过期正文准备补丁；先 ${wsTool.read} 取得正文和 snapshot.revision。`,
      '不要用 create_file overwrite:true、delete_file 或 rename_file 表达普通文本修改，除非任务明确要求文件级操作。',
    ],
    howToUse: [
      `operations 每项包含 operation、可选 targetId、constraints、reason；targetId 来自 ${wsTool.resolveTarget}。`,
      'operation.type 可用：replace_text、delete_text、insert_text、insert_text_at_anchor、append_text、prepend_text、replace_symbol、insert_before_symbol、insert_after_symbol、add_import、remove_import、create_file、delete_file、rename_file、json_patch、custom。',
      '排队可重放候选：replace_text(oldText 唯一)、delete_text(oldText 唯一)、符号类 operation、insert_text_at_anchor(anchorText 唯一)、add_import/remove_import、append_text/prepend_text。apply 时若 revision 已变，内核会尝试在最新快照上重放；失败会要求重新读取。',
      '非并发或不适合重放时，可以使用更直接的 targetId/range/json_patch/custom；关键是 diff 要准确、可审阅。',
      'custom 是扩展点，不是内置通用编辑方式；只有当前工作区注册了能处理该 payload 的 adapter/strategy 时才使用。',
      '如果返回 needs_model_confirmation，表示工具尚未生成事务；请缩小编辑范围/更换 operation，或确认必要后带 confirmRisk:true 重试。',
      `baseRevision 应来自最近一次 ${wsTool.read} 的 snapshot.revision；dryRun:true 只看 diff，不暂存事务。`,
    ],
    examples: [
      '普通单线程替换：operation={ type:"replace_text", path:"src/a.ts", oldText:"return false", newText:"return true" }。',
      '已知同文件并发时插入：operation={ type:"insert_text_at_anchor", path:"src/a.ts", anchorText:"export function run()", position:"before", text:"// note\\n", expectedMatches:1 }。',
      '自然追加文档项：operation={ type:"append_text", path:"CHANGELOG.md", text:"\\n- Fix workspace queueing.\\n", skipIfAlreadyPresent:true }。',
    ],
    notes: [
      `如果 ${wsTool.applyEdit} 返回 BASE_REVISION_MISMATCH，重新 ${wsTool.read} 受影响文件并基于新 revision 准备新事务。`,
      `如果 ${wsTool.applyEdit} 返回 rebasedFiles，继续编辑前重新读取这些路径，确保后续上下文与最新磁盘一致。`,
    ],
  }),
  schema: WorkspacePrepareEditSchema,
  surfaces: {
    preset: {
      description:
        '准备一个简单 replace_text 编辑事务：传 path、oldText、newText 和可选 baseRevision；工具只生成 diff，不写盘。',
      schema: WorkspacePrepareEditPresetSchema,
      normalize: normalizeWorkspacePrepareEditPreset,
    },
    guided: {
      description:
        '准备常用文本/文件编辑事务：edits 支持 replace_text、delete_text、insert_text_at_anchor、append_text、prepend_text、create_file。需要符号/import/json/custom 等高级操作时切换 direct 或 expert。',
      schema: WorkspacePrepareEditGuidedSchema,
      normalize: normalizeWorkspacePrepareEditGuided,
    },
    expert: {
      description:
        '准备完整 workspace kernel 编辑事务；支持全部 operation wrapper、targetId、constraints、evidenceId、符号/import/json/custom 等高级能力。',
      schema: WorkspacePrepareEditSchema,
    },
  },
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionPrepareCapability,
  isConcurrencySafe: () => false,
  execute: async ({ cwd, confirmRisk, ...input }, ctx) => {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: 'prepare edit transaction',
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const preflight = buildEditPreflight(wsTool.prepareEdit, {
      ...input,
      confirmRisk,
    })
    if (preflight) return preflight

    return runWithDirectory(ctx, cwd, async () => {
      try {
        const kernel = await requireKernel(ctx)
        return await kernel.prepareEdit(input)
      } catch (error) {
        augmentRevisionMismatchMessage(error)
        augmentPrepareEditSnapshotHints(error)
        return buildToolErrorResult(wsTool.prepareEdit, error)
      }
    })
  },
}

/** velaros_workspace_amend_edit */
const workspaceAmendEdit: VelaTool<WorkspaceAmendEditInput> = {
  description: toolDescription({
    purpose:
      '在已有准备事务上追加一个或多个局部修补操作；修补会基于该事务的 overlay 内容生成并合并回同一个 transactionId。',
    useWhen: [
      `${wsTool.commitEdit}/${wsTool.validate}/${wsTool.diff} 后模型审核发现少量问题，需要只改某个点或几个点。`,
      '校验发现可定位的小问题，想保留原事务的其他改动并重新校验。',
      '需要在 apply 前合并格式、导入、命名或小范围逻辑修正。',
    ],
    doNotUseWhen: [
      '不要用它创建独立新事务；它只能修补已有 transactionId。',
      '如果原事务范围明显错误、目标文件错误或 diff 大面积偏离，应重新准备事务而不是 amend。',
      `如果事务已 apply，请用新的 ${wsTool.commitEdit}/${wsTool.prepareEdit}，不要 amend 已应用事务。`,
    ],
    howToUse: [
      `传 transactionId 和 operations；operations 形状与 ${wsTool.prepareEdit} 相同，可一次追加一个或多个修补操作。`,
      '修补基于 staged overlay 计算，所以 oldText/anchor 应写事务预览后的内容，而不是磁盘旧内容。',
      `amend 后重新 ${wsTool.validate} 或继续 ${wsTool.commitEdit} 的 apply/review 流程。`,
    ],
    examples: [
      '修一个点：transactionId="tx_abc", operations=[{ operation:{ type:"replace_text", path:"src/a.ts", oldText:"bad", newText:"good" }}]。',
      '补多个点：同一次 operations 放多个 replace_text/insert_text_at_anchor/add_import。',
    ],
  }),
  schema: WorkspaceAmendEditSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionAmendCapability,
  isConcurrencySafe: () => false,
  execute: async ({ confirmRisk, ...input }, ctx) => {
    const preflight = buildEditPreflight(wsTool.amendEdit, {
      operations: input.operations,
      confirmRisk,
    })
    if (preflight) return preflight

    try {
      const kernel = await requireKernel(ctx)
      return await kernel.amendEdit(input)
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      augmentPrepareEditSnapshotHints(error)
      return buildToolErrorResult(wsTool.amendEdit, error, {
        transactionId: input.transactionId,
      })
    }
  },
}

/**
 * velaros_workspace_apply_edit
 *
 * 注意：这里没有再调 prepareWorkspaceMutation；工作区级授权在 prepare
 * 阶段确认。工作区一旦授权开放，内部 diff 风险只作为模型审阅元数据，
 * 不再由工具层按 low/high 风险二次拦截。
 */
function transactionPreflightAdvisories(tx: unknown): ModelPreflightAdvisory[] {
  if (!isPlainObject(tx)) return []
  const changedFiles = isArray(tx.changedFiles) ? tx.changedFiles.filter(isString) : []
  const advisories = [...riskyPathAdvisories(changedFiles, '事务提交')]
  return advisories
}

const workspaceApplyEdit: VelaTool<{ transactionId: string; confirmRisk?: boolean }> = {
  description: toolDescription({
    purpose: '提交已暂存的编辑事务；内核获取文件锁、检查 revision，并将补丁写入磁盘。',
    useWhen: [
      `${wsTool.prepareEdit} 已生成事务，diff 已审阅或风险可接受，准备真正写盘。`,
      `${wsTool.validate}/${wsTool.diff} 通过后需要完成事务。`,
      '多个线程提交同一文件时，可以让 apply 进入内核队列，由文件锁串行写入。',
    ],
    doNotUseWhen: [
      '不要直接用它创建或修改文件；它只能提交已有 transactionId。',
      'diff 未审阅、事务目标不明确或工作区尚未授权时不要 apply；risk 字段只用于模型自我审查和外部监督分析。',
      `遇到 BASE_REVISION_MISMATCH 后不要重复提交同一过期事务；先重新 ${wsTool.read} 并准备事务。`,
    ],
    howToUse: [
      `传 ${wsTool.prepareEdit} 返回的 transactionId。`,
      '如果返回 needs_model_confirmation，表示工具尚未写盘；请先审阅 diff/validate，或确认必要后带 confirmRisk:true 重试。',
      '同一路径 apply 会排队持锁；如果等待期间文件 revision 变化，内核会对可重放 operation 尝试重放，否则报 BASE_REVISION_MISMATCH。',
      '读取返回的 changedFiles、oldRevisions、newRevisions；若有 rebasedFiles，继续编辑前重新读取这些文件。',
    ],
    examples: [
      '提交事务：transactionId="tx_abc123"。',
      '并发场景：两个 team worker apply 同一路径时，后到者等待锁；若补丁可安全重放则写入，否则提示重新读取。',
    ],
  }),
  schema: z.object({
    transactionId: z.string().min(1).describe('编辑事务准备步骤返回的事务 ID'),
    confirmRisk: z
      .boolean()
      .optional()
      .describe('风险预检确认：当工具返回 needs_model_confirmation 后，模型确认必须提交时传 true'),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionApplyCapability,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    if (!input.confirmRisk) {
      const tx =
        'getTransaction' in kernel
          ? (kernel as { getTransaction(idValue: string): unknown }).getTransaction(
              input.transactionId
            )
          : null
      const advisories = transactionPreflightAdvisories(tx)
      if (!advisories.isEmpty) return buildModelPreflightResult(wsTool.applyEdit, advisories)
    }
    try {
      return await withApprovalContext(
        {
          execution: ctx.execution,
          abortSignal: ctx.abortSignal,
        },
        () => kernel.applyEdit({ transactionId: input.transactionId })
      )
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      return buildToolErrorResult(wsTool.applyEdit, error, {
        transactionId: input.transactionId,
      })
    }
  },
}

function summarizePreparedTransaction(tx: PreparedTransaction) {
  return {
    transactionId: tx.transactionId,
    changedFiles: tx.changedFiles,
    changedLines: tx.changedLines,
    risk: tx.risk,
    patchCount: tx.patches.length,
    createdAt: tx.createdAt,
  }
}

function flattenApplyResult(applyResult: ApplyResult) {
  return {
    oldRevisions: applyResult.oldRevisions,
    newRevisions: applyResult.newRevisions,
    rebasedFiles: toOptional(applyResult.rebasedFiles),
    gitTrackedFiles: toOptional(applyResult.gitTrackedFiles),
  }
}

const CommitAutoApplyMaxChangedFiles = 1
const CommitAutoApplyMaxChangedLines = 200
const CommitEditFinalizerCheckIds = new Set(['external.prettier', 'external.eslint'])
const CommitEditNoDefaultValidatorCheck = '__velaros_commit_edit_no_default_finalizers__'

interface CommitEditPreparedGroup {
  groupId: string
  operations: WorkspaceCommitEditInput['operations']
  tx: PreparedTransaction
  validation: ValidationResult
  fix?: FixResult
}

function modelVisibleErrorMessage(error: unknown): string {
  const errorObject = toErrorObject(error)
  const message = errorObject.message
  if (isNonBlankString(message)) return message
  return '工具执行失败，但没有提供可读错误信息。'
}

function modelVisibleErrorDiagnostic(source: string, error: unknown, path?: string): Diagnostic {
  const errorObject = toErrorObject(error)
  return {
    severity: 'error',
    source,
    path: toOptional(path),
    message: modelVisibleErrorMessage(error),
    data: errorObject,
  }
}

function buildToolErrorResult(action: string, error: unknown, extra: Record<string, unknown> = {}) {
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

async function resolveCommitValidationChecks(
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

function buildModelReviewResult(
  action: string,
  reasons: string[],
  extra: Record<string, unknown> = {}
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

function preflightToModelReview(preflight: ReturnType<typeof buildModelPreflightResult>) {
  return buildModelReviewResult(
    preflight.action,
    preflight.advisories.map((advisory) => advisory.message),
    {
      advisories: preflight.advisories,
    }
  )
}

function operationRequiresReview(operation: WorkspaceEditOperationInput): Nullable<string> {
  if (operation.type === 'delete_file') return '包含删除文件操作'
  if (operation.type === 'rename_file') return '包含重命名文件操作'
  if (operation.type === 'create_file' && operation.overwrite) return '包含覆盖式创建文件操作'
  if (operation.type === 'custom') return '包含 custom 扩展编辑操作'
  return null
}

function commitGroupKey(
  item: WorkspacePrepareEditInput['operations'][number],
  index: number
): string {
  const paths = editOperationPaths(item.operation).filter(isNonBlankString)
  if (paths.length === 1) return `file:${paths[0]}`
  if (item.targetId) return `target:${item.targetId}`
  if (paths.length > 1) return `multi:${paths.join('->')}`
  return `operation:${index}`
}

function splitCommitOperations(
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

function transactionRequiresModelReview(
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

function summarizeCommitGroup(group: CommitEditPreparedGroup) {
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

/** velaros_workspace_commit_edit */
const workspaceCommitEdit: VelaTool<WorkspaceCommitEditInput> = {
  description: toolDescription({
    purpose:
      '一步完成编辑事务：生成暂存补丁、用暂存后的内容运行注册校验器，校验通过后默认自动写入磁盘。',
    useWhen: [
      '已经读取足够上下文并准备直接完成一次低风险或中等范围的代码/文本修改。',
      '希望工具自动挡住括号不匹配、JSON 无效、插件语法错误、后置条件失败等可由注册校验器发现的问题。',
      '需要减少 prepare/validate/apply 三段式往返，同时仍保留事务 ID 和版本锁语义。',
    ],
    doNotUseWhen: [
      `用户明确要求先人工审阅 diff 时，仍使用 ${wsTool.prepareEdit} → ${wsTool.diff}/${wsTool.validate} → ${wsTool.applyEdit}。`,
      '不要期待 workspace 核心内置某门语言的完整语义检查；语言/类型/格式能力来自外部注册的 adapter/validator 插件。',
      `遇到 BASE_REVISION_MISMATCH 后不要重复提交同一过期参数；先重新 ${wsTool.read} 并基于最新 revision 重建编辑。`,
    ],
    howToUse: [
      `${wsTool.commitEdit} 的 operations 与 ${wsTool.prepareEdit} 相同；路径仍必须写在 operation.path 内或通过 targetId 定位。`,
      '默认 autoApply:true：只有校验通过且事务低风险、单文件、小变更时才自动 apply；其他情况返回 needs_model_review，不写盘。',
      '默认 autoFix:true：仅对本轮运行的校验器尝试自动修复，并基于 overlay 合入同一事务后重新 validate。',
      'Prettier/ESLint 属于最终整理检查，默认不在 commit_edit 里运行或修复；只有显式传入 checks:["external.prettier"]、checks:["external.eslint"] 时才运行。',
      'autoApply:false 可只生成并校验事务；返回 transactionId 后可继续 diff 或手动 apply。',
      'split:auto 会按文件/target/operation 自动拆成子事务；任一子事务需要审核时，本轮不会写盘。',
      'checks/postconditions 只表达要运行的校验；实际能力由当前工作区注册插件决定。',
      `如果返回 needs_model_review，模型应审阅 diagnostics/diff；局部问题用 ${wsTool.amendEdit} 给对应 transactionId 追加一个或多个修补 operation。`,
    ],
    examples: [
      '一步替换并校验：operations=[{ operation:{ type:"replace_text", path:"src/a.ts", oldText:"return false", newText:"return true" }}]。',
      '带后置条件：postconditions=[{ type:"must_contain", value:"export function" }]。',
    ],
  }),
  schema: WorkspaceCommitEditSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionCommitCapability,
  isConcurrencySafe: () => false,
  execute: async (
    { cwd, confirmRisk, autoApply, autoFix, split, checks, postconditions, ...prepareInput },
    ctx
  ) => {
    const shouldAutoApply = autoApply ?? true
    const shouldAutoFix = autoFix ?? true
    const splitMode = split ?? 'auto'
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: 'commit edit transaction',
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const preflight = buildEditPreflight(wsTool.commitEdit, {
      ...prepareInput,
      confirmRisk,
    })
    if (preflight) return preflightToModelReview(preflight)

    return runWithDirectory(ctx, cwd, async () => {
      const kernel = await requireKernel(ctx)
      const { checks: validationChecks, deferredFinalizerChecks } =
        await resolveCommitValidationChecks(kernel, checks)
      const pendingGroups = splitCommitOperations(prepareInput.operations, splitMode)
      const preparedGroups: CommitEditPreparedGroup[] = []

      for (let index = 0; index < pendingGroups.length; index += 1) {
        const group = pendingGroups[index]
        let tx: PreparedTransaction
        try {
          tx = await kernel.prepareEdit({
            ...prepareInput,
            operations: group.operations,
          })
        } catch (error) {
          if (
            splitMode === 'auto' &&
            group.operations.length > 1 &&
            error instanceof WorkspaceError &&
            error.reason === 'SCOPE_VIOLATION'
          ) {
            pendingGroups.splice(
              index,
              1,
              ...group.operations.map((operation, operationIndex) => ({
                groupId: `${group.groupId}:operation:${operationIndex}`,
                operations: [operation],
              }))
            )
            index -= 1
            continue
          }
          if (error instanceof WorkspaceError && error.reason === 'SCOPE_VIOLATION') {
            return buildModelReviewResult(wsTool.commitEdit, [error.message], {
              failedGroupId: group.groupId,
              error: { reason: error.reason, message: error.message, details: error.details },
            })
          }
          augmentRevisionMismatchMessage(error)
          augmentPrepareEditSnapshotHints(error)
          return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
            failedGroupId: group.groupId,
            error: toErrorObject(error),
            diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.prepare`, error)],
          })
        }

        let validation: ValidationResult
        let fix: FixResult | undefined
        try {
          validation = await attachSystemToolSuggestion(
            await kernel.validate({
              transactionId: tx.transactionId,
              checks: validationChecks,
              postconditions,
            } as ValidateInput),
            ctx
          )
          if (!validation.ok && shouldAutoFix) {
            fix = await attachSystemToolSuggestion(
              await kernel.fixTransaction({
                transactionId: tx.transactionId,
                checks: validationChecks,
                maxPasses: 2,
              }),
              ctx
            )
            if (fix.changed) {
              validation = await attachSystemToolSuggestion(
                await kernel.validate({
                  transactionId: tx.transactionId,
                  checks: validationChecks,
                  postconditions,
                } as ValidateInput),
                ctx
              )
            }
          }
        } catch (error) {
          augmentRevisionMismatchMessage(error)
          return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
            failedGroupId: group.groupId,
            transactionId: tx.transactionId,
            prepared: summarizePreparedTransaction(tx),
            error: toErrorObject(error),
            diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.validate`, error)],
          })
        }
        preparedGroups.push({
          groupId: group.groupId,
          operations: group.operations,
          tx,
          validation,
          fix,
        })
      }

      const transactionSummaries = preparedGroups.map(summarizeCommitGroup)
      const changedFiles = uniqueValues(preparedGroups.flatMap((group) => group.tx.changedFiles))
      const changedLines = preparedGroups.reduce((sum, group) => sum + group.tx.changedLines, 0)
      const risk = preparedGroups.some((group) => group.tx.risk === 'high')
        ? 'high'
        : preparedGroups.some((group) => group.tx.risk === 'medium')
          ? 'medium'
          : 'low'
      const baseResult = {
        transactionId:
          preparedGroups.length === 1 ? preparedGroups[0]?.tx.transactionId : undefined,
        transactionIds: preparedGroups.map((group) => group.tx.transactionId),
        changedFiles,
        changedLines,
        risk,
        transactions: transactionSummaries,
        prepared: preparedGroups.length === 1 ? transactionSummaries[0]?.prepared : undefined,
        validation: preparedGroups.length === 1 ? transactionSummaries[0]?.validation : undefined,
        ...(deferredFinalizerChecks.length > 0
          ? {
              deferredFinalizerChecks,
              finalizerNote:
                'commit_edit 默认跳过 Prettier/ESLint；这些检查应在最终整理阶段运行，或显式通过 checks 请求。',
            }
          : {}),
      }

      const failedGroups = preparedGroups.filter((group) => !group.validation.ok)
      if (!failedGroups.isEmpty) {
        return buildModelReviewResult(
          wsTool.commitEdit,
          failedGroups.map((group) => `子事务 ${group.tx.transactionId} 校验失败`),
          {
            ...baseResult,
            failedTransactions: failedGroups.map(summarizeCommitGroup),
          }
        )
      }

      if (!shouldAutoApply) {
        return {
          ...baseResult,
          status: 'validated' as const,
          changed: false,
          applied: false,
        }
      }

      const reviewReasons = preparedGroups.flatMap((group) => [
        ...transactionRequiresModelReview(group.tx, group.operations),
        ...transactionPreflightAdvisories(group.tx).map((advisory) => advisory.message),
      ])
      if (!reviewReasons.isEmpty && !confirmRisk) {
        return buildModelReviewResult(wsTool.commitEdit, uniqueValues(reviewReasons), baseResult)
      }

      const applyResults: ApplyResult[] = []
      try {
        for (const group of preparedGroups) {
          const applyResult = await withApprovalContext(
            {
              execution: ctx.execution,
              abortSignal: ctx.abortSignal,
            },
            () => kernel.applyEdit({ transactionId: group.tx.transactionId })
          )
          applyResults.push(applyResult)
        }

        if (applyResults.length === 1 && preparedGroups[0]) {
          const [applyResult] = applyResults
          return {
            ...baseResult,
            ...flattenApplyResult(applyResult),
            status: 'applied' as const,
            changed: true,
            applied: true,
            apply: applyResult,
          }
        }

        return {
          ...baseResult,
          oldRevisions: Object.assign({}, ...applyResults.map((result) => result.oldRevisions)),
          newRevisions: Object.assign({}, ...applyResults.map((result) => result.newRevisions)),
          status: 'applied' as const,
          changed: true,
          applied: true,
          applyResults,
        }
      } catch (error) {
        const rolledBackTransactions: string[] = []
        for (const applied of [...applyResults].reverse()) {
          try {
            await kernel.rollback({ transactionId: applied.transactionId })
            rolledBackTransactions.push(applied.transactionId)
          } catch (rollbackError) {
            Log.tag('WorkspaceKernelTools').warn('回滚已应用子事务失败', {
              transactionId: applied.transactionId,
              error: rollbackError,
            })
          }
        }
        if (!rolledBackTransactions.isEmpty && error instanceof Error) {
          error.message = `${error.message} 已尝试回滚已应用子事务：${rolledBackTransactions.join(', ')}。`
        }
        return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
          ...baseResult,
          error: toErrorObject(error),
          diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.apply`, error)],
          rolledBackTransactions,
          appliedTransactionsBeforeFailure: applyResults.map((result) => result.transactionId),
        })
      }
    })
  },
}

/** velaros_workspace_validate */
const workspaceValidate: VelaTool<{
  transactionId?: string
  paths?: string[]
  checks?: string[]
  postconditions?: Array<{ type: string; value: unknown }>
}> = {
  description: toolDescription({
    purpose: '对已暂存事务或一组路径运行工作区注册的校验器，返回诊断和检查结果。',
    useWhen: [
      `${wsTool.prepareEdit} 后、${wsTool.applyEdit} 前，需要确认语法、格式、类型或自定义检查是否通过。`,
      '修改后需要对一组路径做只读验证。',
      '需要用 postconditions 表达额外后置条件。',
    ],
    doNotUseWhen: [
      `不要把它当成读取文件内容或查看 diff 的工具；分别用 ${wsTool.read} 或 ${wsTool.diff}。`,
      '不要认为 validate 通过就等于业务逻辑完全正确；它只覆盖已注册校验器。',
      '不要用它修改文件；本工具只读。',
    ],
    howToUse: [
      '传 transactionId 校验某个暂存事务，或传 paths 校验指定相对路径。',
      'postconditions 可附加结构化条件；返回 ok、diagnostics、checks。',
      '如果返回错误诊断，重新读取相关上下文并准备修复事务。',
    ],
    examples: [
      '提交前校验事务：transactionId="tx_abc123"。',
      '校验两个文件：paths=["src/a.ts","src/b.ts"]。',
    ],
  }),
  schema: z.object({
    transactionId: z.string().optional().describe('校验指定暂存事务'),
    paths: z.array(z.string()).optional().describe('仅校验这些相对路径'),
    checks: z.array(z.string().min(1)).optional().describe('要运行的注册校验器名称'),
    postconditions: z
      .array(z.object({ type: z.string(), value: z.unknown() }))
      .optional()
      .describe('额外后置条件检查'),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceTransactionValidateCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    try {
      const result = await kernel.validate(input as ValidateInput)
      return attachSystemToolSuggestion(result, ctx)
    } catch (error) {
      return buildToolErrorResult(wsTool.validate, error, {
        transactionId: toOptional(input.transactionId),
        paths: toOptional(input.paths),
      })
    }
  },
}

/**
 * velaros_workspace_rollback
 *
 * 回滚已应用事务。语义上是“撤销”操作而非新增写入，因此当前实现选择不再调用
 * prepareWorkspaceMutation 弹出确认——但仍依赖 kernel 内部的事务状态校验，
 * 只有 status='applied' 的事务才能回滚成功。
 */
const workspaceRollback: VelaTool<{ transactionId: string }> = {
  description: toolDescription({
    purpose: '回滚一项已应用的事务，按事务补丁历史恢复受影响文件。',
    useWhen: ['刚 apply 的事务需要撤销。', '验证或用户反馈确认某个已应用事务不应保留。'],
    doNotUseWhen: [
      '不要用它撤销非内核事务产生的手工改动或 git 改动。',
      '不要对未应用、未知或已经回滚的 transactionId 调用。',
      `如果同一路径在该事务后又有重要新改动，先用 ${wsTool.read} 或 ${wsTool.diff} 确认；回滚会写回事务记录中的旧内容。`,
    ],
    howToUse: [
      '传已成功 apply 的 transactionId。',
      '内核会对受影响路径加锁，回滚成功后返回 changedFiles。',
      `回滚后如需继续编辑，重新 ${wsTool.read} 相关文件取得最新 revision。`,
    ],
    examples: ['撤销刚应用的事务：transactionId="tx_abc123"。'],
  }),
  schema: z.object({
    transactionId: z.string().min(1).describe('先前已成功 apply 的事务 ID'),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionRollbackCapability,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.rollback(input)
  },
}

interface WorkspaceDiffResult {
  diff: string
  changedFiles: string[]
  changedLines: number
}

function combineWorkspaceDiffResults(results: WorkspaceDiffResult[]): WorkspaceDiffResult {
  return {
    diff: results
      .map((result) => result.diff)
      .filter(Boolean)
      .join('\n'),
    changedFiles: [...new Set(results.flatMap((result) => result.changedFiles))],
    changedLines: results.reduce((sum, result) => sum + result.changedLines, 0),
  }
}

type WorkspaceBatchTaskType =
  | 'read'
  | 'search'
  | 'resolve'
  | 'prepare'
  | 'apply'
  | 'validate'
  | 'rollback'

const WorkspaceBatchTaskTypeSchema = z.enum([
  'read',
  'search',
  'resolve',
  'prepare',
  'apply',
  'validate',
  'rollback',
])

/** velaros_workspace_diff */
const workspaceDiff: VelaTool<{ transactionId?: string; sessionTransactionIds?: string[] }> = {
  description: toolDescription({
    purpose: '返回指定事务或会话事务集合的统一 diff、变更文件和变更行数。',
    useWhen: [
      `${wsTool.applyEdit} 前需要审阅 ${wsTool.prepareEdit} 生成的补丁。`,
      `${wsTool.applyEdit} 后需要核对某个事务的改动范围。`,
      'orchestrator/team 会话中需要只查看本会话登记过的事务集合。',
    ],
    doNotUseWhen: [
      `不要用它读取文件当前完整内容；用 ${wsTool.read}。`,
      'Orchestrator 模式下不要省略 transactionId 或 sessionTransactionIds，避免读取全局事务 diff。',
      `如果 ${wsTool.applyEdit} 返回 rebasedFiles 且需要继续编辑，不要只看旧 diff；重新 ${wsTool.read} 实际文件。`,
    ],
    howToUse: [
      '传 transactionId 查看单个事务。',
      '传 sessionTransactionIds 合并查看当前会话内多个事务。',
      '返回 diff 可用于人工审阅、风险判断或生成验证摘要。',
    ],
    examples: [
      '查看单个事务 diff：transactionId="tx_abc123"。',
      '查看会话内多个事务：sessionTransactionIds=["tx_a","tx_b"]。',
    ],
  }),
  schema: z.object({
    transactionId: z.string().optional().describe('要查看的事务 ID'),
    sessionTransactionIds: z
      .array(z.string().min(1))
      .optional()
      .describe('仅查看当前 orchestrator 会话登记过的事务 ID 集合'),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceTransactionInspectCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    if (input.sessionTransactionIds && !input.sessionTransactionIds.isEmpty) {
      const results = await Promise.all(
        input.sessionTransactionIds.map((transactionId) => kernel.diff({ transactionId }))
      )
      return combineWorkspaceDiffResults(results)
    }
    return kernel.diff({ transactionId: input.transactionId })
  },
}

/**
 * velaros_workspace_run_batch
 *
 * 把多个 kernel 操作组织成 DAG 并按依赖顺序运行。这里同样依赖 batch 中包含的
 * prepare/apply 任务在自身路径上完成审批；外层不再统一弹一次工作区授权，
 * 由 kernel 在每个写任务前根据 withApprovalContext 注入的执行环境处理。
 */
const workspaceRunBatch: VelaTool<{
  tasks: Array<{
    id: string
    type: WorkspaceBatchTaskType
    input: Record<string, unknown>
    dependsOn?: string[]
  }>
  concurrency?: number
  stopOnError?: boolean
  atomic?: boolean
  mode?: 'dag' | 'prepare-then-apply'
  conflictCheck?: boolean
}> = {
  description: toolDescription({
    purpose:
      '按依赖关系 DAG 批量执行内核任务，并用 concurrency 控制并发度；可选 atomic 回滚本轮已应用写入。',
    useWhen: [
      '多文件重构中有清晰依赖链，想把 read/search/resolve/prepare/apply/validate 编排成批处理。',
      '多个只读任务可以并发，写任务依赖关系明确。',
      '需要 atomic:true 在批次失败时尽量回滚本轮已经应用的事务。',
    ],
    doNotUseWhen: [
      '简单单文件编辑不要使用 batch；直接 read/prepare/diff/validate/apply 更清楚。',
      '需要逐步让用户审阅每个 diff 或处理交互式决策时不要把全部步骤塞进 batch。',
      '不要用 batch 逃避同文件并发设计；已知同文件并发时仍要在 prepare 里选合适的可重放 operation，并用 dependsOn 表达真实依赖。',
    ],
    howToUse: [
      'tasks 每项包含 id、type、input、可选 dependsOn；type 可为 read、search、resolve、prepare、apply、validate。',
      '用 dependsOn 串起 prepare -> validate/diff -> apply 等顺序；相互独立的只读任务可并发。',
      'concurrency 限制同时运行任务数；atomic:true 时失败会尝试回滚本批已应用事务。',
    ],
    examples: [
      '并行读取两个文件后分别准备补丁：readA/readB 无依赖，prepareA 依赖 readA，prepareB 依赖 readB。',
      '同一事务链：prepare1 -> validate1 -> apply1，分别用 dependsOn 表达。',
    ],
  }),
  schema: z.object({
    tasks: z
      .array(
        z.object({
          id: z.string().describe('本批次内唯一任务 ID'),
          type: WorkspaceBatchTaskTypeSchema.describe(
            '任务类型：read | search | resolve | prepare | apply | validate | rollback'
          ),
          input: z.record(z.string(), z.unknown()).describe('该类型任务对应的输入参数'),
          dependsOn: z.array(z.string()).optional().describe('须先完成的先行任务 ID 列表'),
        })
      )
      .min(1),
    concurrency: z.number().int().optional().describe('最大并发任务数（默认 4）'),
    stopOnError: z.boolean().optional().describe('某个任务失败后是否停止后续任务（默认 true）'),
    atomic: z.boolean().optional().describe('失败时是否整批回滚已应用部分'),
    mode: z
      .enum(['dag', 'prepare-then-apply'])
      .optional()
      .describe('批处理模式：dag 直接按依赖执行；prepare-then-apply 先准备并检查冲突再应用'),
    conflictCheck: z.boolean().optional().describe('prepare-then-apply 模式下是否检查准备事务冲突'),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionBatchCapability,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    const batchInput: BatchInput = {
      tasks: input.tasks.map((task) => ({
        id: task.id,
        dependsOn: task.dependsOn,
        op: {
          kind: task.type,
          input: task.input,
        } as BatchInput['tasks'][number]['op'],
      })),
      concurrency: input.concurrency,
      stopOnError: input.stopOnError,
      atomic: input.atomic,
      mode: input.mode,
      conflictCheck: input.conflictCheck,
    }
    return withApprovalContext(
      {
        execution: ctx.execution,
        abortSignal: ctx.abortSignal,
      },
      () => kernel.runBatch(batchInput)
    )
  },
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export const workspaceKernelTools = {
  [wsTool.status]: workspaceStatus,
  [wsTool.read]: workspaceRead,
  [wsTool.stat]: workspaceFileStat,
  [wsTool.search]: workspaceSearch,
  [wsTool.listFiles]: workspaceListFiles,
  [wsTool.symbols]: workspaceSymbols,
  [wsTool.resolveTarget]: workspaceResolveTarget,
  [wsTool.buildEvidence]: workspaceBuildEvidence,
  [wsTool.prepareEdit]: workspacePrepareEdit,
  [wsTool.amendEdit]: workspaceAmendEdit,
  [wsTool.commitEdit]: workspaceCommitEdit,
  [wsTool.applyEdit]: workspaceApplyEdit,
  [wsTool.validate]: workspaceValidate,
  [wsTool.rollback]: workspaceRollback,
  [wsTool.diff]: workspaceDiff,
  [wsTool.runBatch]: workspaceRunBatch,
}
