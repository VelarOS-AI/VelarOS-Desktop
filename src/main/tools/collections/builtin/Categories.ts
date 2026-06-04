import { z } from 'zod'

import {
  buildPluginEntries,
  buildToolSpaceCategoryFilter,
  buildToolSpacePages,
  isPluginBackedToolCategory,
  isPromptFeatureEffectivelyEnabled,
  isReflectEligibleToolSpacePage,
  PluginBackedToolCategoryIds,
  PluginFeatureDescriptions,
  type ToolDiscoveryAvailability,
  ToolDiscoveryAvailabilityValues,
  type ToolDiscoveryNextAction,
  type ToolDiscoverySchemaState,
  type ToolSpacePage,
  type ToolSpacePageKind,
  type ToolSpacePageRisk,
  type ToolSpaceReason,
  type ToolSpaceSchemaPolicy,
} from '@velaros/agent-runtime'
import { ResidentControlToolNames } from '@velaros/core/constants/residentTools'
import {
  DefaultResidentToolCategories,
  expandToolCategoryGroups,
  expandWorkspaceBundleInCategoryList,
  isWorkspaceBundleMemberCategory,
  ToolCategoryDefinitions,
  ToolCategoryDomainValues,
  ToolCategoryGroupDefinitions,
  ToolOsStateValues,
  WorkspaceBundleMemberIds,
  WorkspaceToolCategories,
} from '@velaros/core/constants/toolCategories'

import type {
  ToolCategoryDomainId,
  ToolCategoryGroupId,
  ToolCategoryId,
  ToolOsState,
} from '@shared/types'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import type { ToolContext } from '../../ToolTypes'

const ToolDiscoveryKindValues = ['tool', 'capability', 'plugin'] as const
const ToolMapTargetToolRows = 32
const ToolFindLowConfidenceScoreRatio = 0.3
const ToolFindQueryAllowedCharacters =
  /^[\p{Script=Han}A-Za-z0-9\s_\-./\\:：,，。;；|()[\]{}"'`+*#@!?=&%<>$~]+$/u
const ToolFindQueryHasSearchLanguage = /[\p{Script=Han}A-Za-z]/u

export type ToolAvailability = ToolDiscoveryAvailability
export type ToolDiscoveryKind = ToolSpacePageKind
export type ToolDiscoveryRisk = ToolSpacePageRisk
export type ToolSchemaState = ToolDiscoverySchemaState
export type ToolNextAction = ToolDiscoveryNextAction
export type ToolSchemaPolicy = ToolSpaceSchemaPolicy
export type ToolDiscoveryReason = ToolSpaceReason

export type ToolDiscoveryCard = ToolSpacePage

export interface ToolSearchResultEntry {
  id: string
  kind: ToolDiscoveryKind
  name: string
  categoryId: ToolCategoryId
  summary: string
  score: number
  availability: ToolAvailability
  toolOsState: ToolOsState
  risk: ToolDiscoveryRisk
  schemaState: ToolSchemaState
  schemaPolicy: ToolSchemaPolicy
  nextAction: ToolNextAction
  resident: boolean
  reflectEligible: boolean
  reasons: ToolReasonRef[]
  activation: ToolActivationRef
  read: ToolReadRef
  matchSignals: ToolMatchSignal[]
}

interface ToolMatchSignal {
  field:
    | 'id'
    | 'name'
    | 'category'
    | 'aliases'
    | 'search_hints'
    | 'summary'
    | 'description'
    | 'suitable'
    | 'forbidden'
    | 'schema'
    | 'activation'
    | 'reverse_activation'
  terms: string[]
}

type ToolActivationMethod =
  | 'direct_call'
  | 'reflect_or_page_in'
  | 'page_in_only'
  | 'request_approval'
  | 'request_user_action'
  | 'inspect_reasons'

type ToolDependencyKind =
  | 'workspace_root'
  | 'browser_mode'
  | 'capability'
  | 'plugin'
  | 'runtime'
  | 'residency'

type ToolDependencyState =
  | 'satisfied'
  | 'loadable'
  | 'requires_approval'
  | 'requires_user_action'
  | 'blocked'

type ToolMapCategoryKind = 'bundle' | 'leaf'

interface ToolDependencyGuide {
  id: string
  kind: ToolDependencyKind
  state: ToolDependencyState
  required: boolean
  summary: string
  pageId: Nullable<string>
  pageIn: string[]
  nextTool: Nullable<string>
  reasonKeys: string[]
  activationHint: string
}

interface ToolActivationGuide {
  method: ToolActivationMethod
  summary: string
  pageIn: string[]
  capabilityId: Nullable<string>
  nextTool: Nullable<string>
  notes: string[]
  dependencies: ToolDependencyGuide[]
  activationFlow: string[]
}

type ToolReasonRef = Pick<ToolDiscoveryReason, 'layer' | 'code' | 'message'>

type ToolDependencyRef = Pick<
  ToolDependencyGuide,
  'id' | 'kind' | 'state' | 'required' | 'pageId' | 'pageIn' | 'nextTool' | 'reasonKeys'
>

interface ToolActivationRef {
  method: ToolActivationMethod
  pageIn: string[]
  capabilityId: Nullable<string>
  nextTool: Nullable<string>
  dependencies: ToolDependencyRef[]
}

interface ToolReadRef {
  tool: 'tool_read'
  id: string
  detail: 'brief' | 'full' | 'schema_preview'
}

const toolDiscoveryCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions).sort() as [ToolCategoryId, ...ToolCategoryId[]]
)
const toolDiscoveryCategoryGroupSchema = z.enum(
  Object.keys(ToolCategoryGroupDefinitions).sort() as [
    ToolCategoryGroupId,
    ...ToolCategoryGroupId[],
  ]
)
const toolDiscoveryDomainSchema = z.enum(ToolCategoryDomainValues)
const toolDiscoveryToolOsStateSchema = z.enum(ToolOsStateValues)

export const toolAvailabilitySchema = z.enum(ToolDiscoveryAvailabilityValues)
export const toolDiscoveryKindSchema = z.enum(ToolDiscoveryKindValues)

function expandToolCategoryFilterInput(input: {
  categoryIds: readonly ToolCategoryId[]
  categoryGroupIds?: readonly ToolCategoryGroupId[]
  domainIds?: readonly ToolCategoryDomainId[]
}): ToolCategoryId[] {
  const result: ToolCategoryId[] = []
  const seen = new Set<ToolCategoryId>()
  const domainFilter = new Set(input.domainIds ?? [])

  for (const categoryId of [
    ...input.categoryIds,
    ...expandToolCategoryGroups(input.categoryGroupIds ?? []),
    ...Object.values(ToolCategoryDefinitions)
      .filter((category) => domainFilter.has(category.toolOs.domain))
      .map((category) => category.id),
  ]) {
    if (!seen.has(categoryId)) {
      seen.add(categoryId)
      result.push(categoryId)
    }
  }

  return result
}

function isChineseOrEnglishToolSearchQuery(query: string): boolean {
  return ToolFindQueryHasSearchLanguage.test(query) && ToolFindQueryAllowedCharacters.test(query)
}

const toolSpaceBaseSchema = z.object({
  op: z.enum(['find', 'page', 'map', 'read', 'replace']).describe(
    parameterDescription({
      description: 'ContextOS 工具空间操作。',
      values: [
        'find：按意图查找工具页。',
        'page：分页读取工具页表。',
        'map：按工具类别结构化展开系统工具地图、状态和激活方法。',
        'read：读取指定工具页元数据。',
        'replace：换入/换出工具页，影响后续 AI SDK 暴露的 tools。',
      ],
    })
  ),
})

const toolSpaceFindSchema = toolSpaceBaseSchema.extend({
  op: z.literal('find'),
  query: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .refine(isChineseOrEnglishToolSearchQuery, {
      message: 'tool_find query 只允许使用中文或英文搜索词；数字和工具名常用符号可以作为辅助内容。',
    })
    .describe(
      parameterDescription({
        description: '要搜索的工具意图、能力名、工具名或任务短语；只接受中文或英文搜索词。',
        usage: ['例如 workspace read、browser screenshot、生成 Word、计划、timeoutMs 1000。'],
      })
    ),
  kind: z
    .enum(['tool', 'capability', 'plugin', 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '搜索目标类型。',
      })
    ),
  availability: z
    .enum([...ToolDiscoveryAvailabilityValues, 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '旧兼容页状态过滤；新调用优先使用 toolOsStates。',
      })
    ),
  categoryIds: z
    .array(toolDiscoveryCategorySchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '只搜索这些工具分类或能力分类；workspace 表示工作区父分类，会展开到 workspace-inspect / workspace-edit / workspace-execute，子分类 id 也可直接过滤。',
      })
    ),
  categoryGroupIds: z
    .array(toolDiscoveryCategoryGroupSchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '旧兼容分类组过滤；新调用优先使用 domainIds/toolOsStates。',
      })
    ),
  domainIds: z
    .array(toolDiscoveryDomainSchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '按 ToolOS v2 能力域过滤；domain 只是产品分类，不是权限边界。',
      })
    ),
  toolOsStates: z
    .array(toolDiscoveryToolOsStateSchema)
    .max(4)
    .default([])
    .describe(
      parameterDescription({
        description:
          '按工具页运行态 toolOsState 过滤：resident/loadable/needs_setup/unavailable。',
      })
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(12)
    .describe(
      parameterDescription({
        description: '最多返回多少张工具页卡片。',
      })
    ),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe(
      parameterDescription({
        description: '搜索结果游标；第一页省略，后续使用上一次返回的 nextCursor。',
      })
    ),
})
export const toolSpaceFindMethodSchema = toolSpaceFindSchema.omit({ op: true })

const toolSpacePageSchema = toolSpaceBaseSchema.extend({
  op: z.literal('page'),
  kind: z
    .enum(['tool', 'capability', 'plugin', 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '分页读取的页类型。',
      })
    ),
  availability: z
    .enum([...ToolDiscoveryAvailabilityValues, 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '旧兼容页状态过滤；新调用优先使用 toolOsStates。',
      })
    ),
  categoryIds: z
    .array(toolDiscoveryCategorySchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '只读取这些分类里的工具页；workspace 表示工作区父分类，会展开到 workspace-inspect / workspace-edit / workspace-execute，子分类 id 也可直接过滤。',
      })
    ),
  categoryGroupIds: z
    .array(toolDiscoveryCategoryGroupSchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '旧兼容分类组过滤；新调用优先使用 domainIds/toolOsStates。',
      })
    ),
  domainIds: z
    .array(toolDiscoveryDomainSchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description: '按 ToolOS v2 能力域过滤工具页。',
      })
    ),
  toolOsStates: z
    .array(toolDiscoveryToolOsStateSchema)
    .max(4)
    .default([])
    .describe(
      parameterDescription({
        description: '按工具页运行态 toolOsState 过滤工具页。',
      })
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(80)
    .default(24)
    .describe(
      parameterDescription({
        description: '本页最多返回多少张工具页。',
      })
    ),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe(
      parameterDescription({
        description: '上一页返回的 nextCursor；第一页省略。',
      })
    ),
})
export const toolSpacePageMethodSchema = toolSpacePageSchema.omit({ op: true })

const toolSpaceMapSchema = toolSpaceBaseSchema.extend({
  op: z.literal('map'),
  kind: z
    .enum(['tool', 'capability', 'plugin', 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '地图中包含的页类型。',
      })
    ),
  availability: z
    .enum([...ToolDiscoveryAvailabilityValues, 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '旧兼容页状态过滤；新调用优先使用 toolOsStates。',
      })
    ),
  categoryIds: z
    .array(toolDiscoveryCategorySchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '只展开这些分类里的工具页；空数组表示系统工具地图。workspace 表示工作区父分类，会展开到 workspace-inspect / workspace-edit / workspace-execute，子分类 id 也可直接过滤。',
      })
    ),
  categoryGroupIds: z
    .array(toolDiscoveryCategoryGroupSchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '旧兼容分类组过滤；新调用优先使用 domainIds/toolOsStates。',
      })
    ),
  domainIds: z
    .array(toolDiscoveryDomainSchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '按 ToolOS v2 能力域展开工具地图；domain 只是产品分类，不是权限边界。',
      })
    ),
  toolOsStates: z
    .array(toolDiscoveryToolOsStateSchema)
    .max(4)
    .default([])
    .describe(
      parameterDescription({
        description: '按工具页运行态 toolOsState 过滤工具地图。',
      })
    ),
  categoryLimit: z
    .number()
    .int()
    .min(1)
    .max(12)
    .default(4)
    .describe(
      parameterDescription({
        description: '本页最多返回多少个分类；全量扫描时用 nextCursor 继续下一页。',
      })
    ),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe(
      parameterDescription({
        description: '上一页返回的 nextCursor；第一页省略。',
      })
    ),
  maxToolsPerCategory: z
    .number()
    .int()
    .min(1)
    .max(120)
    .default(8)
    .describe(
      parameterDescription({
        description: '每个分类最多展开多少个工具页，避免一次返回过大。',
      })
    ),
})
export const toolSpaceMapMethodSchema = toolSpaceMapSchema.omit({ op: true })

const toolSpaceReadSchema = toolSpaceBaseSchema.extend({
  op: z.literal('read'),
  ids: z
    .array(z.string().trim().min(1).max(180))
    .min(1)
    .max(12)
    .describe(
      parameterDescription({
        description: '要读取详情的工具页 id。',
        usage: ['从 tool_find/tool_page 返回的 id 中选择。'],
      })
    ),
  detail: z
    .enum(['brief', 'full', 'schema_preview'])
    .default('brief')
    .describe(
      parameterDescription({
        description:
          '详情级别。具体工具页在 schema_preview / full 下会尽量返回真实 inputSchema 调用契约；执行仍受 toolOsState、activation.dependencies、插件、workspace root 和审批状态约束。',
      })
    ),
  surface: z
    .enum(['preset', 'guided', 'direct', 'expert'])
    .optional()
    .describe(
      parameterDescription({
        description: '期望查看的工具表面；当前实现只用于返回说明，不改变会话状态。',
      })
    ),
})
export const toolSpaceReadMethodSchema = toolSpaceReadSchema.omit({ op: true })

const toolSpaceReplaceSchema = toolSpaceBaseSchema.extend({
  op: z.literal('replace'),
  pageIn: z
    .array(z.string().trim().min(1).max(180))
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '要换入的工具页 id。工具页会在后续轮次真实出现在 AI SDK tools 中；插件页只返回用户动作需求。',
      })
    ),
  pageOut: z
    .array(z.string().trim().min(1).max(180))
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description: '要降低驻留优先级或卸载的工具页 id。',
      })
    ),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .describe(
      parameterDescription({
        description: '为什么需要这次工具页替换。',
      })
    ),
})
export const toolSpaceReplaceMethodSchema = toolSpaceReplaceSchema
  .omit({ op: true })
  .superRefine((value, issueCtx) => {
    if (!value.pageIn.isEmpty || !value.pageOut.isEmpty) {
      return
    }

    issueCtx.addIssue({
      code: 'custom',
      message: 'replace 至少需要 pageIn 或 pageOut 一个目标。',
      path: ['pageIn'],
    })
  })

const toolBatchSchema = z.object({
  action: z
    .enum(['plan', 'discover', 'read', 'import', 'replace', 'remove'])
    .describe(parameterDescription({ description: '批量工具管理动作。' })),
  queries: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(240)
        .refine(isChineseOrEnglishToolSearchQuery, {
          message:
            'tool_batch queries 只允许使用中文或英文搜索词；数字和工具名常用符号可以作为辅助内容。',
        })
    )
    .max(6)
    .default([])
    .describe(parameterDescription({ description: '批量搜索的任务意图、工具名或能力名。' })),
  categoryIds: z
    .array(toolDiscoveryCategorySchema)
    .max(8)
    .default([])
    .describe(parameterDescription({ description: '要批量发现、导入或移除的工具分类。' })),
  categoryGroupIds: z
    .array(toolDiscoveryCategoryGroupSchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '旧兼容分类组过滤；新调用优先使用 domainIds/toolOsStates。',
      })
    ),
  domainIds: z
    .array(toolDiscoveryDomainSchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          '要批量发现、导入或移除的 ToolOS v2 能力域；domain 不是权限边界，会展开为现有工具分类。',
      })
    ),
  toolOsStates: z
    .array(toolDiscoveryToolOsStateSchema)
    .max(4)
    .default([])
    .describe(
      parameterDescription({
        description:
          '要批量匹配的工具页运行态 toolOsState；常用于一次性发现 loadable 或 needs_setup 页。',
      })
    ),
  pageIds: z
    .array(z.string().trim().min(1).max(180))
    .max(20)
    .default([])
    .describe(parameterDescription({ description: '要批量读取、导入或移除的工具页 id。' })),
  pageIn: z
    .array(z.string().trim().min(1).max(180))
    .max(20)
    .default([])
    .describe(parameterDescription({ description: '显式换入的工具页 id。' })),
  pageOut: z
    .array(z.string().trim().min(1).max(180))
    .max(20)
    .default([])
    .describe(parameterDescription({ description: '显式换出的工具页 id。' })),
  kinds: z
    .array(toolDiscoveryKindSchema)
    .max(3)
    .default(['tool', 'capability', 'plugin'])
    .describe(parameterDescription({ description: '批量匹配的页类型。' })),
  availability: z
    .enum([...ToolDiscoveryAvailabilityValues, 'all'])
    .default('all')
    .describe(parameterDescription({ description: '旧兼容页状态过滤；新调用优先使用 toolOsStates。' })),
  detail: z
    .enum(['brief', 'schema_preview', 'full'])
    .default('brief')
    .describe(parameterDescription({ description: 'read 动作的详情级别。' })),
  maxMatchesPerQuery: z
    .number()
    .int()
    .min(1)
    .max(12)
    .default(4)
    .describe(parameterDescription({ description: '每个 query 最多导入或返回多少个候选页。' })),
  maxToolsPerCategory: z
    .number()
    .int()
    .min(1)
    .max(40)
    .default(12)
    .describe(parameterDescription({ description: '每个分类最多返回多少个工具页。' })),
  dryRun: z
    .boolean()
    .default(false)
    .describe(parameterDescription({ description: '为 true 时只计划，不改变会话工具状态。' })),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .describe(parameterDescription({ description: '为什么需要这次批量工具管理。' })),
})

export const toolBatchMethodSchema = toolBatchSchema.superRefine((value, issueCtx) => {
  const targetCount =
    value.queries.length +
    value.categoryIds.length +
    value.categoryGroupIds.length +
    value.domainIds.length +
    value.toolOsStates.length +
    value.pageIds.length +
    value.pageIn.length +
    value.pageOut.length
  if (targetCount > 0) {
    return
  }
  issueCtx.addIssue({
    code: 'custom',
    message: 'tool_batch 至少需要 queries、categoryIds、pageIds、pageIn 或 pageOut 一个目标。',
    path: ['queries'],
  })
})

export const toolSpaceSchema = z.discriminatedUnion('op', [
  toolSpaceFindSchema,
  toolSpacePageSchema,
  toolSpaceMapSchema,
  toolSpaceReadSchema,
  toolSpaceReplaceSchema,
])

export type ToolSpaceInput = z.input<typeof toolSpaceSchema>

export {
  buildPluginEntries,
  isPluginBackedToolCategory,
  isPromptFeatureEffectivelyEnabled,
  PluginBackedToolCategoryIds,
  PluginFeatureDescriptions,
}

const ToolSearchSynonymGroups: readonly string[][] = [
  [
    'enable',
    'enabled',
    'enabling',
    'activate',
    'activation',
    'turn on',
    'open',
    'load',
    '开启',
    '启用',
    '激活',
    '打开',
  ],
  ['disable', 'disabled', 'deactivate', 'turn off', 'unload', '关闭', '停用', '禁用'],
  ['plugin', 'extension', 'connector', 'capability', 'feature', '插件', '连接器', '能力'],
  ['action', 'operation', 'user action', '用户动作', '用户操作', '动作', '操作'],
  [
    'approval',
    'approve',
    'confirmation',
    'confirm',
    'authorization',
    'permission',
    '用户确认',
    '授权',
    '批准',
  ],
  [
    'prompt',
    'card',
    'cards',
    'dialog',
    'action card',
    'action cards',
    '动作卡',
    '动作卡片',
    '卡片',
  ],
  ['show', 'display', 'render', 'present', '展示', '显示'],
  ['command', 'commands', 'cmd', 'shell', 'terminal', 'process', 'exec', '命令', '终端'],
  ['workspace', 'project', 'repo', 'repository', 'root', '工作区', '项目', '仓库'],
  ['search', 'find', 'lookup', 'query', '搜索', '查找', '查询'],
  ['read', 'inspect', 'view', 'list', '读取', '查看', '列出'],
  ['write', 'edit', 'modify', 'update', 'save', '写入', '编辑', '修改', '保存'],
  [
    'timeout',
    'timeoutms',
    'deadline',
    'duration',
    'millisecond',
    'milliseconds',
    'ms',
    '超时',
    '毫秒',
  ],
  ['url', 'uri', 'link', 'address', '网址', '链接', '地址'],
  ['path', 'file', 'filename', 'directory', 'cwd', 'working directory', '路径', '文件', '目录'],
]

const ToolSearchSynonyms = new Map<string, string[]>(
  ToolSearchSynonymGroups.flatMap((group) =>
    group.map((term) => [term, group.filter((candidate) => candidate !== term)] as const)
  )
)

function splitIdentifierSearchTerm(term: string): string[] {
  return term
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_.-]+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function stemEnglishSearchTerm(term: string): string {
  if (!/^[a-z]+$/.test(term) || term.length <= 3) {
    return term
  }
  if (term.endsWith('ies') && term.length > 4) {
    return `${term.slice(0, -3)}y`
  }
  if (term.endsWith('ing') && term.length > 5) {
    const stem = term.slice(0, -3)
    return /([a-z])\1$/.test(stem) ? stem.slice(0, -1) : stem
  }
  if (term.endsWith('ed') && term.length > 4) {
    return term.slice(0, -2)
  }
  if (term.endsWith('es') && term.length > 4) {
    return term.slice(0, -2)
  }
  if (term.endsWith('s') && !term.endsWith('ss')) {
    return term.slice(0, -1)
  }
  return term
}

function expandSearchTerm(term: string): string[] {
  const normalized = term.toLowerCase()
  const stemmed = stemEnglishSearchTerm(normalized)
  const terms = [normalized, stemmed, ...splitIdentifierSearchTerm(term)]
  if (/[一-龥]/.test(term) && [...term].length >= 3) {
    const chars = [...term]
    for (const size of [2, 3]) {
      for (let index = 0; index <= chars.length - size; index += 1) {
        terms.push(chars.slice(index, index + size).join(''))
      }
    }
  }

  return [
    ...new Set([
      ...terms,
      ...(ToolSearchSynonyms.get(normalized) ?? []),
      ...(ToolSearchSynonyms.get(stemmed) ?? []),
    ]),
  ]
}

function phraseSearchTerms(terms: readonly string[]): string[] {
  const phrases: string[] = []
  for (const size of [2, 3]) {
    for (let index = 0; index <= terms.length - size; index += 1) {
      phrases.push(terms.slice(index, index + size).join(' '))
    }
  }
  return phrases
}

function splitSearchTerms(query: string): string[] {
  const rawTerms = query
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s,，。/\\:：;；|_]+/)
    .map((term) => term.trim())
    .filter(Boolean)

  return [...new Set([...rawTerms, ...phraseSearchTerms(rawTerms)].flatMap(expandSearchTerm))]
}

interface ToolSearchScoreContext {
  schemaTextById: ReadonlyMap<string, string>
  activationTextById: ReadonlyMap<string, string>
  reverseActivationTextByName: ReadonlyMap<string, string>
}

function matchedTermsForField(value: string, terms: readonly string[]): string[] {
  const normalized = value.toLowerCase()
  return terms.filter((term) => normalized.includes(term))
}

function scoreField(value: string, terms: readonly string[], weight: number): number {
  return matchedTermsForField(value, terms).length * weight
}

function scoreCard(
  card: ToolDiscoveryCard,
  terms: readonly string[],
  context: ToolSearchScoreContext
): number {
  if (terms.isEmpty) {
    return 0
  }

  const aliasText = card.aliases.join(' ')
  const searchHintText = card.searchHints.join(' ')
  const suitableText = card.suitable.join(' ')
  const forbiddenText = card.forbidden.join(' ')
  return (
    scoreField(card.id, terms, 24) +
    scoreField(card.name, terms, 32) +
    scoreField(card.categoryId, terms, 16) +
    scoreField(aliasText, terms, 20) +
    scoreField(searchHintText, terms, 14) +
    scoreField(card.summary, terms, 10) +
    scoreField(card.description ?? '', terms, 8) +
    scoreField(suitableText, terms, 6) +
    scoreField(forbiddenText, terms, 2) +
    scoreField(context.schemaTextById.get(card.id) ?? '', terms, 18) +
    scoreField(context.activationTextById.get(card.id) ?? '', terms, 8) +
    scoreField(context.reverseActivationTextByName.get(card.name) ?? '', terms, 18)
  )
}

function buildMatchSignal(
  field: ToolMatchSignal['field'],
  value: string,
  terms: readonly string[]
): Nullable<ToolMatchSignal> {
  const matchedTerms = [...new Set(matchedTermsForField(value, terms))].slice(0, 8)
  if (matchedTerms.isEmpty) {
    return null
  }
  return {
    field,
    terms: matchedTerms,
  }
}

function buildMatchSignals(
  card: ToolDiscoveryCard,
  terms: readonly string[],
  context: ToolSearchScoreContext
): ToolMatchSignal[] {
  const signals = [
    buildMatchSignal('id', card.id, terms),
    buildMatchSignal('name', card.name, terms),
    buildMatchSignal('category', card.categoryId, terms),
    buildMatchSignal('aliases', card.aliases.join(' '), terms),
    buildMatchSignal('search_hints', card.searchHints.join(' '), terms),
    buildMatchSignal('summary', card.summary, terms),
    buildMatchSignal('description', card.description ?? '', terms),
    buildMatchSignal('suitable', card.suitable.join(' '), terms),
    buildMatchSignal('forbidden', card.forbidden.join(' '), terms),
    buildMatchSignal('schema', context.schemaTextById.get(card.id) ?? '', terms),
    buildMatchSignal('activation', context.activationTextById.get(card.id) ?? '', terms),
    buildMatchSignal(
      'reverse_activation',
      context.reverseActivationTextByName.get(card.name) ?? '',
      terms
    ),
  ]

  return signals.filter(isPresent)
}

export function buildToolDiscoveryCards(ctx: ToolContext): ToolDiscoveryCard[] {
  return buildToolSpacePages(ctx)
}

function activationCapabilityIdForCategory(categoryId: ToolCategoryId): string {
  return categoryId === 'workspace' || isWorkspaceBundleMemberCategory(categoryId)
    ? 'capability:workspace'
    : `capability:${categoryId}`
}

function subCategoryIdsForCategory(categoryId: ToolCategoryId): ToolCategoryId[] {
  return categoryId === 'workspace' ? [...WorkspaceBundleMemberIds] : []
}

function parentCategoryIdForCategory(categoryId: ToolCategoryId): Nullable<ToolCategoryId> {
  return isWorkspaceBundleMemberCategory(categoryId) ? 'workspace' : null
}

function categoryKindForCategory(categoryId: ToolCategoryId): ToolMapCategoryKind {
  return subCategoryIdsForCategory(categoryId).isEmpty ? 'leaf' : 'bundle'
}

function activationCapabilityIdForCard(card: ToolDiscoveryCard): Nullable<string> {
  if (card.kind === 'plugin') {
    return null
  }
  return activationCapabilityIdForCategory(card.categoryId)
}

function reasonKey(reason: ToolDiscoveryReason): string {
  return `${reason.layer}.${reason.code}`
}

function hasReason(
  card: ToolDiscoveryCard,
  layer: ToolDiscoveryReason['layer'],
  code: string
): boolean {
  return card.reasons.some((reason) => reason.layer === layer && reason.code === code)
}

function isControlRoleToolPage(card: ToolDiscoveryCard): boolean {
  return card.kind === 'tool' && hasReason(card, 'runtime', 'control_tool')
}

function buildToolDependencyGuides(card: ToolDiscoveryCard): ToolDependencyGuide[] {
  const dependencies: ToolDependencyGuide[] = []
  const capabilityId = activationCapabilityIdForCard(card)

  if (hasReason(card, 'workspace', 'missing_root')) {
    dependencies.push({
      id: 'workspace_root',
      kind: 'workspace_root',
      state: 'requires_user_action',
      required: true,
      summary:
        '工作区类工具必须先有 active workspace root；这是调用工作区读写/执行工具前的硬前置条件。',
      pageId: 'tool:workspace_roots',
      pageIn: ['tool:workspace_roots'],
      nextTool: 'workspace_roots',
      reasonKeys: ['workspace.missing_root'],
      activationHint:
        '先 tool_replace(pageIn:["tool:workspace_roots"])；下一轮用 workspace_roots(action:list/add/switch) 进入真实项目 root。',
    })
  }

  if (hasReason(card, 'browser_mode', 'isolated')) {
    dependencies.push({
      id: 'browser_mode_project_workspace',
      kind: 'browser_mode',
      state: 'blocked',
      required: true,
      summary: '当前 browser mode 隔离本地项目工具，必须先切回项目工作区或退出隔离状态。',
      pageId: 'tool:workspace_roots',
      pageIn: ['tool:workspace_roots'],
      nextTool: 'workspace_roots',
      reasonKeys: ['browser_mode.isolated'],
      activationHint:
        '先用工具空间换入工作区 root 管理入口，再切换回项目 root；不要重复调用被隔离的本地工具。',
    })
  }

  if (hasReason(card, 'approval', 'required')) {
    dependencies.push({
      id: capabilityId ?? card.id,
      kind: 'capability',
      state: 'requires_approval',
      required: true,
      summary: '目标工具所属能力尚未启用；先申请能力页，优先按 capability 一类激活。',
      pageId: capabilityId ?? card.id,
      pageIn: [capabilityId ?? card.id],
      nextTool: 'tool_replace',
      reasonKeys: ['approval.required'],
      activationHint: `先 tool_replace(pageIn:["${capabilityId ?? card.id}"])；授权通过后，目标工具会按动态工具空间预算换入/暴露。`,
    })
  }

  if (hasReason(card, 'plugin', 'user_action_required')) {
    dependencies.push({
      id: 'plugin_user_action',
      kind: 'plugin',
      state: 'requires_user_action',
      required: true,
      summary: '目标能力依赖插件或连接器，不能静默开启，必须向用户展示动作卡。',
      pageId: 'tool:show_user_action_cards',
      pageIn: ['tool:show_user_action_cards'],
      nextTool: 'show_user_action_cards',
      reasonKeys: ['plugin.user_action_required'],
      activationHint:
        '先 tool_find/tool_read 定位 plugin 页；再换入 show_user_action_cards，构造 blocking=true 的用户动作卡等待用户开启。',
    })
  }

  if (
    hasReason(card, 'runtime', 'unavailable') ||
    hasReason(card, 'runtime', 'no_available_tools')
  ) {
    dependencies.push({
      id: 'runtime_available_tool',
      kind: 'runtime',
      state: 'blocked',
      required: true,
      summary: '工具或能力在当前运行态不可用。',
      pageId: null,
      pageIn: [],
      nextTool: 'tool_map',
      reasonKeys: card.reasons.filter((reason) => reason.layer === 'runtime').map(reasonKey),
      activationHint: '回到 tool_map/tool_find 查看替代工具或等待运行态恢复。',
    })
  }

  if (hasReason(card, 'resident', 'loadable')) {
    const canReflect = card.reflectEligible
    dependencies.push({
      id: `resident:${card.id}`,
      kind: 'residency',
      state: 'loadable',
      required: false,
      summary: canReflect
        ? '工具已授权但不在本轮可见工具空间；需要 schema 时先 read，连续使用时 page-in。'
        : '工具已授权但不在本轮可见工具空间；该工具不能被反射代理调用，需要先 page-in。',
      pageId: card.id,
      pageIn: [card.id],
      nextTool: canReflect ? 'tool_reflect' : 'tool_replace',
      reasonKeys: ['resident.loadable'],
      activationHint: canReflect
        ? '一次性调用：tool_read(detail:"schema_preview") 后 tool_reflect；连续调用：tool_replace(pageIn:[tool]) 后下一轮调用真实工具。'
        : 'tool_replace(pageIn:[tool]) 后下一轮调用真实工具；control-role 工具不能通过 tool_reflect 嵌套调用。',
    })
  }

  if (hasReason(card, 'resident', 'visible') || hasReason(card, 'capability', 'enabled')) {
    dependencies.push({
      id: card.kind === 'tool' ? `resident:${card.id}` : card.id,
      kind: card.kind === 'tool' ? 'residency' : 'capability',
      state: 'satisfied',
      required: false,
      summary: card.kind === 'tool' ? '工具已在本轮可见工具空间中。' : '能力已经启用。',
      pageId: card.id,
      pageIn: [],
      nextTool: card.kind === 'tool' ? card.name : null,
      reasonKeys: card.reasons
        .filter((reason) => reason.layer === 'resident' || reason.layer === 'capability')
        .map(reasonKey),
      activationHint:
        card.kind === 'tool' ? '直接调用真实工具。' : '查看具体工具页决定直接调用或 page-in。',
    })
  }

  return dependencies
}

function buildActivationFlow(input: {
  card: ToolDiscoveryCard
  method: ToolActivationMethod
  pageIn: readonly string[]
  nextTool: Nullable<string>
  dependencies: readonly ToolDependencyGuide[]
}): string[] {
  const flow = input.dependencies
    .filter((dependency) => dependency.required && dependency.state !== 'satisfied')
    .map((dependency) => dependency.activationHint)

  if (input.method === 'direct_call') {
    flow.push(`直接调用 ${input.card.name}，使用本轮 AI SDK tools 中的完整 schema。`)
  } else if (input.method === 'reflect_or_page_in') {
    flow.push(
      `一次性：tool_read(ids:["${input.card.id}"], detail:"schema_preview") 后用 tool_reflect(toolName:"${input.card.name}")。`
    )
    flow.push(
      `连续使用：tool_replace(pageIn:["${input.card.id}"])，下一轮直接调用 ${input.card.name}。`
    )
  } else if (input.method === 'page_in_only') {
    if (input.card.kind === 'capability') {
      flow.push(
        `tool_replace(pageIn:["${input.card.id}"]) 启用该能力；下一轮重新查看具体工具页状态，再按目标工具 activation 调用。`
      )
    } else if (isControlRoleToolPage(input.card)) {
      flow.push(
        `tool_replace(pageIn:["${input.card.id}"])，下一轮直接调用 ${input.card.name}；不要用反射代理调用该 control-role 工具。`
      )
    } else {
      flow.push(
        `tool_replace(pageIn:["${input.card.id}"])，下一轮直接调用 ${input.card.name}。`
      )
    }
  } else if (input.method === 'request_approval') {
    const target = input.pageIn[0] ?? input.card.id
    flow.push(
      `tool_replace(pageIn:["${target}"]) 请求启用能力；通过后重新读取工具状态或下一轮调用。`
    )
  } else if (input.method === 'request_user_action') {
    if (!input.pageIn.isEmpty) {
      flow.push(
        `先 tool_replace(pageIn:${JSON.stringify(input.pageIn)}) 换入前置入口，再调用 ${input.nextTool ?? '对应工具'} 完成用户动作。`
      )
    } else {
      flow.push('查看 reasons，按 workspace/plugin/connector 的具体阻塞项请求用户动作。')
    }
  } else {
    flow.push('查看 reasons 和 dependency guide，改查替代工具或处理阻塞条件。')
  }

  return [...new Set(flow)]
}

function withActivationDependencies(
  card: ToolDiscoveryCard,
  guide: Omit<ToolActivationGuide, 'dependencies' | 'activationFlow'>
): ToolActivationGuide {
  const dependencies = buildToolDependencyGuides(card)
  return {
    ...guide,
    dependencies,
    activationFlow: buildActivationFlow({
      card,
      method: guide.method,
      pageIn: guide.pageIn,
      nextTool: guide.nextTool,
      dependencies,
    }),
  }
}

function buildToolActivationGuide(card: ToolDiscoveryCard): ToolActivationGuide {
  if (card.availability === 'visible') {
    return withActivationDependencies(card, {
      method: 'direct_call',
      summary: '已在本轮 AI SDK tools 中暴露完整 schema，可直接调用。',
      pageIn: [],
      capabilityId: activationCapabilityIdForCard(card),
      nextTool: card.kind === 'tool' ? card.name : null,
      notes: ['按当前工具 schema 直接构造参数。'],
    })
  }

  if (card.availability === 'loadable') {
    if (!card.reflectEligible) {
      if (card.kind === 'capability') {
        return withActivationDependencies(card, {
          method: 'page_in_only',
          summary:
            '该能力已预授权但尚未启用；用 tool_replace page-in 启用能力，下一轮再按具体工具页状态调用目标工具。',
          pageIn: [card.id],
          capabilityId: activationCapabilityIdForCard(card),
          nextTool: 'tool_replace',
          notes: [
            '能力页本身不是可执行工具；启用后重新查看目标工具页，按目标工具的 toolOsState、activation 和 schema 执行。',
            'tool_read 可查看能力状态和依赖；需要执行任务时读取具体工具页的 inputSchema。',
          ],
        })
      }

      const controlTool = isControlRoleToolPage(card)
      return withActivationDependencies(card, {
        method: 'page_in_only',
        summary: controlTool
          ? '已授权但未驻留；该工具属于 control-role 或嵌套控制入口，不能通过 tool_reflect 调用，必须 tool_replace page-in 后下一轮直接调用。'
          : '已授权但未驻留；该工具不支持反射代理调用，必须 tool_replace page-in 后下一轮直接调用。',
        pageIn: [card.id],
        capabilityId: activationCapabilityIdForCard(card),
        nextTool: 'tool_replace',
        notes: controlTool
          ? [
              'tool_read 可查看 inputSchema，但执行路径必须使用 tool_replace page-in。',
              '不要通过 tool_reflect、call_tool_chain 或 call_tool_with_timeout 嵌套调用 control-role 工具。',
            ]
          : ['tool_read 可查看 inputSchema，但执行路径必须使用 tool_replace page-in。'],
      })
    }

    return withActivationDependencies(card, {
      method: 'reflect_or_page_in',
      summary:
        '已授权但未驻留；偶发一次先 tool_read(detail:"schema_preview") 再 tool_reflect，连续使用则 tool_replace page-in 后下一轮调用真实工具。',
      pageIn: [card.id],
      capabilityId: activationCapabilityIdForCard(card),
      nextTool: 'tool_reflect',
      notes: [
        'read(detail:"schema_preview") 返回 inputSchema 时，可直接用 tool_reflect 一次性调用。',
        '需要多次调用或更稳定的 AI SDK schema 时，用 replace page-in。',
      ],
    })
  }

  if (card.availability === 'requires_approval') {
    const capabilityId = activationCapabilityIdForCard(card)
    return withActivationDependencies(card, {
      method: 'request_approval',
      summary: '能力尚未启用；先用 tool_replace 请求启用能力或目标工具页。',
      pageIn: [capabilityId ?? card.id],
      capabilityId,
      nextTool: 'tool_replace',
      notes: ['replace 通过后，下一轮再调用真实工具；未通过则按 requiresApprovalDetails 处理。'],
    })
  }

  if (card.availability === 'requires_user_action') {
    const missingWorkspaceRoot = card.reasons.some(
      (reason) => reason.layer === 'workspace' && reason.code === 'missing_root'
    )
    const pluginUserAction = card.reasons.some(
      (reason) => reason.layer === 'plugin' && reason.code === 'user_action_required'
    )
    return withActivationDependencies(card, {
      method: 'request_user_action',
      summary: missingWorkspaceRoot
        ? '缺少 active workspace root；先用 workspace_roots 进入或切换项目 root。'
        : pluginUserAction
          ? '插件或连接器需要用户手动开启；先用 show_user_action_cards 请求用户动作。'
          : '需要先完成用户动作；查看 reasons 决定是工作区、插件还是连接器。',
      pageIn: missingWorkspaceRoot
        ? ['tool:workspace_roots']
        : pluginUserAction
          ? ['tool:show_user_action_cards']
          : [],
      capabilityId: activationCapabilityIdForCard(card),
      nextTool: missingWorkspaceRoot
        ? 'workspace_roots'
        : pluginUserAction
          ? 'show_user_action_cards'
          : null,
      notes: ['完成用户动作后重新查看工具页状态，不要重复调用当前不可用工具。'],
    })
  }

  return withActivationDependencies(card, {
    method: 'inspect_reasons',
    summary: '当前不可用；先查看 reasons，改查工具空间状态清单或选择替代工具。',
    pageIn: [],
    capabilityId: activationCapabilityIdForCard(card),
    nextTool: 'tool_map',
    notes: ['用 tool_page/tool_find/tool_read 查看系统所有工具状态、功能摘要和替代路径。'],
  })
}

function summarizeReasonRef(reason: ToolDiscoveryReason): ToolReasonRef {
  return {
    layer: reason.layer,
    code: reason.code,
    message: reason.message,
  }
}

function summarizeDependencyRef(dependency: ToolDependencyGuide): ToolDependencyRef {
  return {
    id: dependency.id,
    kind: dependency.kind,
    state: dependency.state,
    required: dependency.required,
    pageId: dependency.pageId,
    pageIn: dependency.pageIn,
    nextTool: dependency.nextTool,
    reasonKeys: dependency.reasonKeys,
  }
}

function summarizeActivationRef(activation: ToolActivationGuide): ToolActivationRef {
  return {
    method: activation.method,
    pageIn: activation.pageIn,
    capabilityId: activation.capabilityId,
    nextTool: activation.nextTool,
    dependencies: activation.dependencies.map(summarizeDependencyRef),
  }
}

function buildToolActivationRef(card: ToolDiscoveryCard): ToolActivationRef {
  return summarizeActivationRef(buildToolActivationGuide(card))
}

function summarizeToolAccessRef(card: ToolDiscoveryCard) {
  return {
    finalState: card.access.finalState,
    toolOsState: card.access.toolOsState,
    nextAction: card.access.nextAction,
    gates: card.access.gates,
  }
}

function readRefForToolSpacePage(card: ToolDiscoveryCard): ToolReadRef {
  return {
    tool: 'tool_read',
    id: card.id,
    detail: card.kind === 'tool' ? 'schema_preview' : 'brief',
  }
}

function summarizeToolSpacePageRef(
  card: ToolDiscoveryCard,
  optionsOrIndex: { includeAccess?: boolean } | number = {}
) {
  const includeAccess =
    typeof optionsOrIndex === 'number' ? true : optionsOrIndex.includeAccess !== false
  return {
    id: card.id,
    kind: card.kind,
    name: card.name,
    categoryId: card.categoryId,
    summary: card.summary,
    availability: card.availability,
    toolOsState: card.toolOsState,
    risk: card.risk,
    schemaState: card.schemaState,
    schemaPolicy: card.schemaPolicy,
    nextAction: card.nextAction,
    resident: card.resident,
    reflectEligible: card.reflectEligible,
    ...(includeAccess ? { access: summarizeToolAccessRef(card) } : {}),
    reasons: card.reasons.map(summarizeReasonRef),
    activation: buildToolActivationRef(card),
    read: readRefForToolSpacePage(card),
  }
}

type ToolBatchPageSummary = ReturnType<typeof summarizeToolSpacePageRef>

interface ToolBatchCategorySummary {
  categoryId: ToolCategoryId
  categoryLabel: string
  totalPages: number
  returnedPageCount: number
  pages: ToolBatchPageSummary[]
}

interface ToolBatchQueryResult {
  query: string
  pages: ToolSearchResultEntry[]
}

interface ToolBatchResolvedTargets {
  matchedCards: ToolDiscoveryCard[]
  explicitPageIds: string[]
  expandedCategoryIds: ToolCategoryId[]
  missingPageIds: string[]
  queryResults: ToolBatchQueryResult[]
  resolvedPageIn: string[]
  resolvedPageOut: string[]
}

function uniqueToolSpaceIds(ids: readonly string[]): string[] {
  return [
    ...new Set(
      ids
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    ),
  ]
}

function summarizeToolBatchPage(card: ToolDiscoveryCard): ToolBatchPageSummary {
  return summarizeToolSpacePageRef(card)
}

function groupToolBatchPages(
  cards: readonly ToolDiscoveryCard[],
  maxToolsPerCategory: number
): ToolBatchCategorySummary[] {
  const grouped = new Map<ToolCategoryId, ToolDiscoveryCard[]>()
  for (const card of cards) {
    const entries = grouped.get(card.categoryId) ?? []
    entries.push(card)
    grouped.set(card.categoryId, entries)
  }

  return [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([categoryId, categoryCards]) => {
      const sortedCards = [...categoryCards].sort((left, right) => left.name.localeCompare(right.name))
      const returnedCards = sortedCards.slice(0, maxToolsPerCategory)
      return {
        categoryId,
        categoryLabel: ToolCategoryDefinitions[categoryId]?.label ?? categoryId,
        totalPages: sortedCards.length,
        returnedPageCount: returnedCards.length,
        pages: returnedCards.map(summarizeToolBatchPage),
      }
    })
}

function pageIdsForCategories(
  cards: readonly ToolDiscoveryCard[],
  categoryIds: readonly ToolCategoryId[],
  kinds: readonly ToolDiscoveryKind[],
  maxToolsPerCategory: number,
  toolOsStates: readonly ToolOsState[] = []
): string[] {
  const categoryFilter = buildToolSpaceCategoryFilter([...categoryIds])
  if (!categoryFilter) {
    return []
  }

  const kindFilter = new Set<ToolDiscoveryKind>(kinds)
  const toolOsStateFilter = toolOsStates.isEmpty ? null : new Set<ToolOsState>(toolOsStates)
  const grouped = new Map<ToolCategoryId, ToolDiscoveryCard[]>()
  for (const card of cards) {
    if (
      !categoryFilter.has(card.categoryId) ||
      !kindFilter.has(card.kind) ||
      (toolOsStateFilter && !toolOsStateFilter.has(card.toolOsState))
    ) {
      continue
    }
    const entries = grouped.get(card.categoryId) ?? []
    entries.push(card)
    grouped.set(card.categoryId, entries)
  }

  const pageIds: string[] = []
  for (const categoryId of [...grouped.keys()].sort((left, right) => left.localeCompare(right))) {
    const sortedCards = [...(grouped.get(categoryId) ?? [])].sort((left, right) =>
      left.name.localeCompare(right.name)
    )
    pageIds.push(...sortedCards.slice(0, maxToolsPerCategory).map((card) => card.id))
  }
  return uniqueToolSpaceIds(pageIds)
}

function capabilityPageIdsForCategories(
  cardsById: ReadonlyMap<string, ToolDiscoveryCard>,
  categoryIds: readonly ToolCategoryId[],
  toolOsStates: readonly ToolOsState[] = []
): string[] {
  const toolOsStateFilter = toolOsStates.isEmpty ? null : new Set<ToolOsState>(toolOsStates)
  return uniqueToolSpaceIds(
    categoryIds
      .map(activationCapabilityIdForCategory)
      .filter((id) => {
        if (!toolOsStateFilter) {
          return true
        }
        const card = cardsById.get(id)
        return !!card && toolOsStateFilter.has(card.toolOsState)
      })
  )
}

function addCardsById(
  target: Map<string, ToolDiscoveryCard>,
  cardsById: ReadonlyMap<string, ToolDiscoveryCard>,
  ids: readonly string[]
): void {
  for (const id of ids) {
    const card = cardsById.get(id)
    if (card) {
      target.set(card.id, card)
    }
  }
}

function resolveToolBatchTargets(
  ctx: ToolContext,
  input: z.output<typeof toolBatchMethodSchema>
): ToolBatchResolvedTargets {
  const cards = buildToolDiscoveryCards(ctx)
  const cardsById = new Map(cards.map((card) => [card.id, card]))
  const matchedCardsById = new Map<string, ToolDiscoveryCard>()
  const explicitPageIds = uniqueToolSpaceIds([...input.pageIds, ...input.pageIn, ...input.pageOut])
  const expandedCategoryIds = expandToolCategoryFilterInput(input)
  const categoryCapabilityPageIds = capabilityPageIdsForCategories(
    cardsById,
    expandedCategoryIds,
    input.toolOsStates
  )
  const categoryPageIds = pageIdsForCategories(
    cards,
    expandedCategoryIds,
    input.kinds,
    input.maxToolsPerCategory,
    input.toolOsStates
  )
  const stateOnlyPageIds =
    expandedCategoryIds.isEmpty && !input.toolOsStates.isEmpty
      ? pageIdsForCategories(
          cards,
          Object.keys(ToolCategoryDefinitions) as ToolCategoryId[],
          input.kinds,
          input.maxToolsPerCategory,
          input.toolOsStates
        )
      : []

  addCardsById(matchedCardsById, cardsById, explicitPageIds)
  addCardsById(matchedCardsById, cardsById, categoryCapabilityPageIds)
  addCardsById(matchedCardsById, cardsById, categoryPageIds)
  addCardsById(matchedCardsById, cardsById, stateOnlyPageIds)

  const queryResults = input.queries.map((query) => {
    const result = searchToolDiscoveryCards(
      ctx,
      toolSpaceFindSchema.parse({
        op: 'find',
        query,
        kind: input.kinds.length === 1 ? input.kinds[0] : 'all',
        availability: input.availability,
        categoryIds: [],
        categoryGroupIds: [],
        domainIds: input.domainIds,
        toolOsStates: input.toolOsStates,
        limit: input.maxMatchesPerQuery,
      })
    )
    addCardsById(
      matchedCardsById,
      cardsById,
      result.pages.map((page) => page.id)
    )
    return {
      query,
      pages: result.pages,
    }
  })
  const queryPageIds = queryResults.flatMap((entry) => entry.pages.map((page) => page.id))
  const explicitPageIn = uniqueToolSpaceIds([...input.pageIds, ...input.pageIn])
  const explicitPageOut = uniqueToolSpaceIds(input.pageOut)

  return {
    matchedCards: [...matchedCardsById.values()],
    explicitPageIds,
    expandedCategoryIds,
    missingPageIds: explicitPageIds.filter((id) => !cardsById.has(id)),
    queryResults,
    resolvedPageIn:
      input.action === 'remove'
        ? []
        : uniqueToolSpaceIds([
            ...categoryCapabilityPageIds,
            ...(input.toolOsStates.isEmpty ? [] : categoryPageIds),
            ...explicitPageIn,
            ...queryPageIds,
            ...stateOnlyPageIds,
          ]),
    resolvedPageOut:
      input.action === 'remove'
        ? uniqueToolSpaceIds([
            ...categoryCapabilityPageIds,
            ...stateOnlyPageIds,
            ...input.pageIds,
            ...input.pageOut,
          ])
        : explicitPageOut,
  }
}

function summarizeToolBatchFilters(
  input: z.output<typeof toolBatchMethodSchema>,
  resolved: ToolBatchResolvedTargets
) {
  return {
    kinds: input.kinds,
    availability: input.availability,
    categoryIds: input.categoryIds,
    categoryGroupIds: input.categoryGroupIds,
    domainIds: input.domainIds,
    toolOsStates: input.toolOsStates,
    expandedCategoryIds: resolved.expandedCategoryIds,
    maxMatchesPerQuery: input.maxMatchesPerQuery,
    maxToolsPerCategory: input.maxToolsPerCategory,
  }
}

function buildToolSpaceStatusSummary(cards: readonly ToolDiscoveryCard[]) {
  const byKind = Object.fromEntries(
    ToolDiscoveryKindValues.map((kind) => [kind, cards.filter((card) => card.kind === kind).length])
  )
  return {
    total: cards.length,
    totalPages: cards.length,
    totalTools: byKind.tool,
    totalCapabilities: byKind.capability,
    totalPlugins: byKind.plugin,
    byKind,
    byAvailability: Object.fromEntries(
      ToolDiscoveryAvailabilityValues.map((availability) => [
        availability,
        cards.filter((card) => card.availability === availability).length,
      ])
    ),
    byToolOsState: Object.fromEntries(
      ToolOsStateValues.map((state) => [
        state,
        cards.filter((card) => card.toolOsState === state).length,
      ])
    ),
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function collectSchemaSearchText(value: unknown, output: string[], depth = 0): void {
  if (depth > 6 || output.length > 240) {
    return
  }
  if (typeof value === 'string') {
    output.push(value)
    output.push(...splitIdentifierSearchTerm(value))
    return
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    output.push(String(value))
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectSchemaSearchText(item, output, depth + 1)
    }
    return
  }
  if (!isPlainObject(value)) {
    return
  }
  for (const [key, item] of Object.entries(value)) {
    output.push(key)
    output.push(...splitIdentifierSearchTerm(key))
    collectSchemaSearchText(item, output, depth + 1)
  }
}

function schemaSearchText(
  resolvedSchema: Nullable<{ profileId: string; description: string; schema: unknown }>
): string {
  if (!resolvedSchema) {
    return ''
  }
  const pieces = [resolvedSchema.profileId, resolvedSchema.description]
  collectSchemaSearchText(resolvedSchema.schema, pieces)
  return pieces.join(' ')
}

function activationSearchText(card: ToolDiscoveryCard): string {
  const activation = buildToolActivationGuide(card)
  return [
    activation.method,
    activation.summary,
    activation.capabilityId,
    activation.nextTool,
    ...activation.pageIn,
    ...activation.notes,
    ...activation.activationFlow,
    ...activation.dependencies.flatMap((dependency) => [
      dependency.id,
      dependency.kind,
      dependency.state,
      dependency.summary,
      dependency.pageId,
      dependency.nextTool,
      dependency.activationHint,
      ...dependency.pageIn,
      ...dependency.reasonKeys,
    ]),
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
}

function buildToolSearchScoreContext(
  ctx: ToolContext,
  cards: readonly ToolDiscoveryCard[]
): ToolSearchScoreContext {
  const schemaTextById = new Map<string, string>()
  const activationTextById = new Map<string, string>()
  const reverseActivationTextByName = new Map<string, string[]>()

  for (const card of cards) {
    schemaTextById.set(card.id, schemaSearchText(readToolSchema(ctx, card)))

    const activation = buildToolActivationGuide(card)
    const activationText = activationSearchText(card)
    activationTextById.set(card.id, activationText)

    for (const dependency of activation.dependencies) {
      const nextToolNames = [
        dependency.nextTool,
        ...dependency.pageIn
          .filter((pageId) => pageId.startsWith('tool:'))
          .map((pageId) => pageId.slice('tool:'.length)),
      ].filter((toolName): toolName is string => typeof toolName === 'string')

      for (const nextToolName of nextToolNames) {
        const existing = reverseActivationTextByName.get(nextToolName) ?? []
        existing.push(activationText)
        reverseActivationTextByName.set(nextToolName, existing)
      }
    }
  }

  return {
    schemaTextById,
    activationTextById,
    reverseActivationTextByName: new Map(
      [...reverseActivationTextByName.entries()].map(([toolName, texts]) => [
        toolName,
        [...new Set(texts)].join(' '),
      ])
    ),
  }
}

export function searchToolDiscoveryCards(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceFindSchema>
) {
  const terms = splitSearchTerms(input.query)
  const expandedCategoryIds = expandToolCategoryFilterInput(input)
  const categoryFilter = buildToolSpaceCategoryFilter(expandedCategoryIds)
  const kindFilter = input.kind === 'all' ? null : input.kind
  const availabilityFilter = input.availability === 'all' ? null : input.availability
  const toolOsStateFilter = input.toolOsStates.isEmpty ? null : new Set(input.toolOsStates)
  const cards = buildToolDiscoveryCards(ctx)
  const scoreContext = buildToolSearchScoreContext(ctx, cards)
  const domainCards = cards
    .filter((card) => !kindFilter || card.kind === kindFilter)
    .filter((card) => !availabilityFilter || card.availability === availabilityFilter)
    .filter((card) => !toolOsStateFilter || toolOsStateFilter.has(card.toolOsState))
    .filter((card) => !categoryFilter || categoryFilter.has(card.categoryId))
  const scored = domainCards
    .map((card) => ({ card, score: scoreCard(card, terms, scoreContext) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score
      }
      return left.card.name.localeCompare(right.card.name)
    })
  const topScore = scored[0]?.score ?? 0
  const confidenceCutoffScore = Math.ceil(topScore * ToolFindLowConfidenceScoreRatio)
  const relevantScored = confidenceCutoffScore > 0
    ? scored.filter((entry) => entry.score >= confidenceCutoffScore)
    : scored
  const lowConfidenceDiscarded = scored.length - relevantScored.length

  const offset = parseToolSpaceCursor(input.cursor)
  const page = relevantScored.slice(offset, offset + input.limit)
  const nextOffset = offset + page.length
  const hasMore = nextOffset < relevantScored.length
  const nextCursor = hasMore ? String(nextOffset) : null
  const statusSummary = {
    ...buildToolSpaceStatusSummary(domainCards),
    scope: 'search_domain' as const,
    matchedTotal: relevantScored.length,
    lowConfidenceDiscarded,
    confidenceCutoffScore,
    matchedStatusSummary: buildToolSpaceStatusSummary(relevantScored.map((entry) => entry.card)),
  }
  return {
    op: 'find' as const,
    query: input.query,
    filters: {
      kind: input.kind,
      availability: input.availability,
      categoryIds: input.categoryIds,
      categoryGroupIds: input.categoryGroupIds,
      domainIds: input.domainIds,
      toolOsStates: input.toolOsStates,
      expandedCategoryIds,
      limit: input.limit,
      cursor: toNullable(input.cursor),
    },
    page: {
      returnedPageCount: page.length,
      matchedTotal: relevantScored.length,
      lowConfidenceDiscarded,
      confidenceCutoffScore,
      hasMore,
      nextCursor,
    },
    pages: page.map(
      ({ card, score }) =>
        ({
          ...summarizeToolSpacePageRef(card),
          score,
          matchSignals: buildMatchSignals(card, terms, scoreContext),
        }) satisfies ToolSearchResultEntry
    ),
    statusSummary,
    hasMore,
    nextCursor,
    message: '这是工具页索引；复杂说明和完整 schema 请按 read 字段调用 tool_read。',
  }
}

function parseToolSpaceCursor(cursor: Nullable<string> | undefined): number {
  if (!cursor) {
    return 0
  }

  const value = Number(cursor)
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function filterToolSpaceCards(
  cards: ToolDiscoveryCard[],
  input: {
    kind: 'tool' | 'capability' | 'plugin' | 'all'
    availability: ToolAvailability | 'all'
    categoryIds: ToolCategoryId[]
    categoryGroupIds?: ToolCategoryGroupId[]
    domainIds?: ToolCategoryDomainId[]
    toolOsStates?: ToolOsState[]
  }
): ToolDiscoveryCard[] {
  const categoryFilter = buildToolSpaceCategoryFilter(expandToolCategoryFilterInput(input))
  const kindFilter = input.kind === 'all' ? null : input.kind
  const availabilityFilter = input.availability === 'all' ? null : input.availability
  const toolOsStateFilter =
    !input.toolOsStates || input.toolOsStates.isEmpty
      ? null
      : new Set<ToolOsState>(input.toolOsStates)

  return cards
    .filter((card) => !kindFilter || card.kind === kindFilter)
    .filter((card) => !availabilityFilter || card.availability === availabilityFilter)
    .filter((card) => !toolOsStateFilter || toolOsStateFilter.has(card.toolOsState))
    .filter((card) => !categoryFilter || categoryFilter.has(card.categoryId))
    .sort((left, right) => {
      if (left.kind !== right.kind) {
        return left.kind.localeCompare(right.kind)
      }
      if (left.categoryId !== right.categoryId) {
        return left.categoryId.localeCompare(right.categoryId)
      }
      return left.name.localeCompare(right.name)
    })
}

export function pageToolDiscoveryCards(
  ctx: ToolContext,
  input: z.output<typeof toolSpacePageSchema>
) {
  const expandedCategoryIds = expandToolCategoryFilterInput(input)
  const cards = filterToolSpaceCards(buildToolDiscoveryCards(ctx), input)
  const offset = parseToolSpaceCursor(input.cursor)
  const page = cards.slice(offset, offset + input.limit)
  const nextOffset = offset + page.length

  return {
    op: 'page' as const,
    filters: {
      kind: input.kind,
      availability: input.availability,
      categoryIds: input.categoryIds,
      categoryGroupIds: input.categoryGroupIds,
      domainIds: input.domainIds,
      toolOsStates: input.toolOsStates,
      expandedCategoryIds,
      limit: input.limit,
      cursor: toNullable(input.cursor),
    },
    page: {
      returnedPageCount: page.length,
      totalPageCount: cards.length,
      hasMore: nextOffset < cards.length,
      nextCursor: nextOffset < cards.length ? String(nextOffset) : null,
    },
    pages: page.map(summarizeToolSpacePageRef),
    statusSummary: buildToolSpaceStatusSummary(cards),
    message: '这是工具页索引；复杂说明和完整 schema 请按 read 字段调用 tool_read。',
  }
}

function summarizeToolSpaceMapPage(card: ToolDiscoveryCard) {
  return summarizeToolSpacePageRef(card, { includeAccess: false })
}

function effectiveToolMapToolsPerCategory(input: z.output<typeof toolSpaceMapSchema>): number {
  const categoryLimit = Math.max(1, input.categoryLimit)
  const rowBudgetForCategory = Math.max(1, Math.floor(ToolMapTargetToolRows / categoryLimit))
  return Math.min(input.maxToolsPerCategory, rowBudgetForCategory)
}

function toolMapParameterAdjustments(
  input: z.output<typeof toolSpaceMapSchema>,
  effectiveMaxToolsPerCategory: number
) {
  if (effectiveMaxToolsPerCategory === input.maxToolsPerCategory) {
    return []
  }

  return [
    {
      parameter: 'maxToolsPerCategory',
      requested: input.maxToolsPerCategory,
      effective: effectiveMaxToolsPerCategory,
      reason: 'category_row_budget',
      message:
        'maxToolsPerCategory was capped by the map row budget; use categoryIds or tool_page to inspect a category in full.',
    },
  ]
}

function buildToolSpaceMapGuide(ctx: ToolContext, cards: readonly ToolDiscoveryCard[]) {
  const visibleToolNames = new Set(ctx.getCurrentVisibleToolNames?.() ?? [])
  const hasWorkspaceRoot = ctx.hasWorkspaceRoot?.() ?? true
  const browserModeActive = ctx.isBrowserModeActive?.() ?? false
  const workspaceRootTool = cards.find((card) => card.id === 'tool:workspace_roots')
  const showUserActionTool = cards.find((card) => card.id === 'tool:show_user_action_cards')
  const kernelTools = ResidentControlToolNames.map((name) => ({
    name,
    visible: visibleToolNames.has(name),
  }))

  return {
    fixedToolSpace: { kernelTools },
    stateLegend: [
      {
        toolOsState: 'resident',
        availability: 'visible',
        meaning: '工具已驻留在本轮 AI SDK tools 中。',
        nextStep: 'call_tool',
      },
      {
        toolOsState: 'loadable',
        availability: 'loadable',
        meaning: '已授权或可通过 tool_replace 申请/换入；不需要把它当作权限分类。',
        nextStep: 'follow page.activation.method',
      },
      {
        toolOsState: 'needs_setup',
        availability: 'requires_user_action',
        meaning: '存在 workspace root、插件、连接器或浏览器站点等前置 setup。',
        nextStep: 'follow page.activation.dependencies',
      },
      {
        toolOsState: 'unavailable',
        availability: 'unavailable',
        meaning: '当前运行态不可用或被策略阻止，通常需要替代方案。',
        nextStep: '查看 reasons，改用替代工具',
      },
    ],
    dependencyRules: [
      {
        id: 'workspace-root-before-workspace-tools',
        appliesToCategoryIds: ['workspace', ...WorkspaceToolCategories],
        requiredBefore: ['tool_call', 'tool_reflect', 'capability_activation'],
        status: hasWorkspaceRoot ? 'satisfied' : 'requires_user_action',
        prerequisite: {
          id: 'workspace_root',
          kind: 'workspace_root',
          pageId: workspaceRootTool?.id ?? 'tool:workspace_roots',
          availability: workspaceRootTool?.availability ?? 'unavailable',
          pageIn:
            workspaceRootTool && workspaceRootTool.availability !== 'visible'
              ? ['tool:workspace_roots']
              : [],
          nextTool: 'workspace_roots',
        },
      },
      {
        id: 'capability-before-hidden-tools',
        appliesToAvailability: ['requires_approval'],
        requiredBefore: ['tool_call', 'tool_reflect', 'page_in_tool'],
        status: 'per_page',
        prerequisite: {
          id: 'capability:*',
          kind: 'capability',
          pageId: 'capability:<category>',
          availability: 'requires_approval',
          pageIn: ['capability:<category>'],
          nextTool: 'tool_replace',
        },
      },
      {
        id: 'plugin-before-plugin-tools',
        appliesToCategoryIds: [...PluginBackedToolCategoryIds],
        requiredBefore: ['capability_activation', 'tool_call', 'tool_reflect'],
        status: showUserActionTool?.availability === 'visible' ? 'ready' : 'load_tool_entry',
        prerequisite: {
          id: 'plugin_user_action',
          kind: 'plugin',
          pageId: showUserActionTool?.id ?? 'tool:show_user_action_cards',
          availability: showUserActionTool?.availability ?? 'unavailable',
          pageIn:
            showUserActionTool && showUserActionTool.availability !== 'visible'
              ? ['tool:show_user_action_cards']
              : [],
          nextTool: 'show_user_action_cards',
        },
      },
      {
        id: 'browser-mode-isolates-local-tools',
        appliesToCategoryIds: ['workspace', ...WorkspaceToolCategories, 'system-control'],
        requiredBefore: ['local_tool_call'],
        status: browserModeActive ? 'blocked' : 'satisfied',
        prerequisite: {
          id: 'project_workspace_mode',
          kind: 'browser_mode',
          pageId: workspaceRootTool?.id ?? 'tool:workspace_roots',
          availability: workspaceRootTool?.availability ?? 'unavailable',
          pageIn:
            browserModeActive && workspaceRootTool && workspaceRootTool.availability !== 'visible'
              ? ['tool:workspace_roots']
              : [],
          nextTool: 'workspace_roots',
        },
      },
    ],
  }
}

export function mapToolDiscoveryCards(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceMapSchema>
) {
  const allCards = buildToolDiscoveryCards(ctx)
  const expandedCategoryIds = expandToolCategoryFilterInput(input)
  const filteredCards = filterToolSpaceCards(allCards, input)
  const categoryOrder = new Map(
    Object.keys(ToolCategoryDefinitions).map((categoryId, index) => [categoryId, index])
  )
  const grouped = new Map<ToolCategoryId, ToolDiscoveryCard[]>()

  for (const card of filteredCards) {
    const list = grouped.get(card.categoryId) ?? []
    list.push(card)
    grouped.set(card.categoryId, list)
  }

  const orderedCategoryEntries = [...grouped.entries()].sort(
    ([left], [right]) =>
      (categoryOrder.get(left) ?? Number.MAX_SAFE_INTEGER) -
        (categoryOrder.get(right) ?? Number.MAX_SAFE_INTEGER) || left.localeCompare(right)
  )

  const categoryOffset = parseToolSpaceCursor(input.cursor)
  const pagedCategoryEntries = orderedCategoryEntries.slice(
    categoryOffset,
    categoryOffset + input.categoryLimit
  )
  const nextCategoryOffset = categoryOffset + pagedCategoryEntries.length
  const effectiveMaxToolsPerCategory = effectiveToolMapToolsPerCategory(input)
  const parameterAdjustments = toolMapParameterAdjustments(input, effectiveMaxToolsPerCategory)

  const categories = pagedCategoryEntries.map(([categoryId, cards]) => {
    const capability = cards.find((card) => card.kind === 'capability')
    const tools = cards.filter((card) => card.kind === 'tool')
    const plugins = cards.filter((card) => card.kind === 'plugin')
    const visibleTools = tools.slice(0, effectiveMaxToolsPerCategory)
    const definition = ToolCategoryDefinitions[categoryId]
    const subCategoryIds = subCategoryIdsForCategory(categoryId)
    const childCards = subCategoryIds.flatMap((subCategoryId) => grouped.get(subCategoryId) ?? [])
    const childTools = childCards.filter((card) => card.kind === 'tool')

    return {
      categoryId,
      categoryKind: categoryKindForCategory(categoryId),
      parentCategoryId: parentCategoryIdForCategory(categoryId),
      subCategoryIds,
      label: definition?.label ?? categoryId,
      summary: definition?.description ?? null,
      toolOs: definition?.toolOs ?? null,
      statusSummary: buildToolSpaceStatusSummary(cards),
      childStatusSummary: subCategoryIds.isEmpty ? null : buildToolSpaceStatusSummary(childCards),
      capability: capability ? summarizeToolSpaceMapPage(capability) : null,
      activation: capability
        ? buildToolActivationRef(capability)
        : {
            method: 'inspect_reasons' as const,
            pageIn: [],
            capabilityId: `capability:${categoryId}`,
            nextTool: 'tool_map',
            dependencies: [],
          },
      tools: visibleTools.map(summarizeToolSpaceMapPage),
      plugins: plugins.map(summarizeToolSpaceMapPage),
      totalToolCount: tools.length,
      childToolCount: childTools.length,
      toolsReturnedCount: visibleTools.length,
      hasMoreTools: visibleTools.length < tools.length,
      hiddenToolCount: Math.max(0, tools.length - visibleTools.length),
      toolPage:
        visibleTools.length < tools.length
          ? {
              tool: 'tool_page' as const,
              categoryIds: [categoryId],
              kind: 'tool' as const,
              availability: input.availability,
            }
          : null,
    }
  })
  const truncatedInCategories = categories
    .filter((category) => category.hasMoreTools)
    .map((category) => category.categoryId)

  return {
    op: 'map' as const,
    filters: {
      kind: input.kind,
      availability: input.availability,
      categoryIds: input.categoryIds,
      categoryGroupIds: input.categoryGroupIds,
      domainIds: input.domainIds,
      toolOsStates: input.toolOsStates,
      expandedCategoryIds,
      categoryLimit: input.categoryLimit,
      cursor: toNullable(input.cursor),
      maxToolsPerCategory: input.maxToolsPerCategory,
      effectiveMaxToolsPerCategory,
      parameterAdjusted: !parameterAdjustments.isEmpty,
      parameterAdjustments,
    },
    page: {
      returnedCategoryCount: categories.length,
      totalCategoryCount: orderedCategoryEntries.length,
      hasMore: nextCategoryOffset < orderedCategoryEntries.length,
      nextCursor:
        nextCategoryOffset < orderedCategoryEntries.length ? String(nextCategoryOffset) : null,
      returnedCategoryIds: categories.map((category) => category.categoryId),
      remainingCategoryIds: orderedCategoryEntries
        .slice(nextCategoryOffset)
        .map(([categoryId]) => categoryId),
      truncatedInCategories,
    },
    statusSummary: buildToolSpaceStatusSummary(filteredCards),
    guide: buildToolSpaceMapGuide(ctx, allCards),
    categories,
    message:
      '这是分页工具页索引；保留一句摘要，复杂说明和完整 schema 请按 read 字段调用 tool_read，需要更多分类时用 page.nextCursor 继续。',
  }
}

function isReflectEligibleToolCard(card: ToolDiscoveryCard): boolean {
  return isReflectEligibleToolSpacePage(card)
}

function readToolSchema(
  ctx: ToolContext,
  card: ToolDiscoveryCard
): Nullable<{ profileId: string; description: string; schema: unknown }> {
  if (card.kind !== 'tool' || !ctx.describeToolInputSchema) {
    return null
  }

  return ctx.describeToolInputSchema(card.name)
}

function buildSchemaPreview(
  card: ToolDiscoveryCard,
  resolvedSchema: Nullable<{ profileId: string; description: string; schema: unknown }>,
  requestedSurface: Nullable<string>
) {
  return {
    schemaState: card.schemaState,
    surface: resolvedSchema?.profileId ?? requestedSurface ?? null,
    hasAuthoritativeSchema: isPresent(resolvedSchema),
    note: isPresent(resolvedSchema)
      ? 'inputSchema 为真实参数结构；执行仍受 toolOsState、activation.dependencies、插件、workspace root 和审批状态约束。'
      : card.kind === 'tool'
        ? '当前注册表未返回 inputSchema；不要猜参数，先确认工具注册或换入后使用真实工具 schema。'
        : '非工具页没有 inputSchema；请读取其关联 tool 页。',
  }
}

function buildFullToolReadDetails(
  card: ToolDiscoveryCard,
  resolvedSchema: Nullable<{ profileId: string; description: string; schema: unknown }>
) {
  const oneShotGuidance = card.reflectEligible
    ? '需要偶发一次调用 loadable 工具时，先按 schema 构造参数再用 tool_reflect。'
    : 'reflectEligible=false 时不要使用 tool_reflect；先 tool_replace page-in，下一轮直接调用真实工具。'
  return {
    aliases: card.aliases,
    suitable: card.suitable,
    forbidden: card.forbidden,
    schemaDescription: resolvedSchema?.description ?? null,
    readGuidance: [
      'inputSchema 是参数契约；执行仍以 toolOsState 和 activation.dependencies 为准，permissions 仅表示底层能力/风险标签。',
      oneShotGuidance,
      '需要连续调用时，用 tool_replace page-in 后下一轮直接调用真实工具。',
    ],
  }
}

export function describeToolDiscoveryCards(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReadSchema>
) {
  const cardsById = new Map(buildToolDiscoveryCards(ctx).map((card) => [card.id, card]))
  const pages: Array<{
    id: string
    kind: ToolDiscoveryKind
    name: string
    categoryId: ToolCategoryId
    description: string
    permissions: string[]
    risk: ToolDiscoveryRisk
    availability: ToolAvailability
    toolOsState: ToolOsState
    schemaState: ToolSchemaState
    schemaPolicy: ToolSchemaPolicy
    schemaPreview?: unknown
    fullDetails?: unknown
    inputSchema?: unknown
    reflectEligible?: boolean
    resident: boolean
    reasons: ToolDiscoveryReason[]
    activation: ToolActivationGuide
    nextAction: ToolNextAction
  }> = []
  const missingIds: string[] = []

  for (const id of input.ids) {
    const card = cardsById.get(id)
    if (!card) {
      missingIds.push(id)
      continue
    }

    // 具体工具页的 input schema 是调用契约，不隐藏；插件、workspace root 和能力开关
    // 仍由执行策略控制，schema 只帮助模型正确构造后续 tool_reflect 或真实工具参数。
    const resolvedSchema =
      input.detail === 'schema_preview' || input.detail === 'full'
        ? readToolSchema(ctx, card)
        : null
    const reflectEligible = isReflectEligibleToolCard(card)

    pages.push({
      id: card.id,
      kind: card.kind,
      name: card.name,
      categoryId: card.categoryId,
      description: input.detail === 'brief' ? card.summary : (card.description ?? card.summary),
      permissions: card.permissions,
      risk: card.risk,
      availability: card.availability,
      toolOsState: card.toolOsState,
      schemaState: card.schemaState,
      schemaPolicy: card.schemaPolicy,
      reflectEligible,
      resident: card.resident,
      reasons: card.reasons,
      activation: buildToolActivationGuide(card),
      inputSchema: resolvedSchema?.schema,
      schemaPreview:
        input.detail === 'schema_preview' || input.detail === 'full'
          ? buildSchemaPreview(card, resolvedSchema, input.surface ?? null)
          : undefined,
      fullDetails:
        input.detail === 'full' ? buildFullToolReadDetails(card, resolvedSchema) : undefined,
      nextAction: card.nextAction,
    })
  }

  return {
    op: 'read' as const,
    pages,
    missingIds,
    message: missingIds.isEmpty
      ? '已读取工具页详情；具体工具页会返回 inputSchema 调用契约。'
      : '部分工具页 id 不存在；请回到 tool_find 重新选择。',
  }
}

function protectedCategoryIds(categoryIds: readonly ToolCategoryId[]): ToolCategoryId[] {
  const protectedSet = new Set(DefaultResidentToolCategories)
  return [...new Set(categoryIds.filter((id) => protectedSet.has(id)))]
}

type ToolSpaceReplacePageDetail = Pick<
  ToolDiscoveryCard,
  | 'id'
  | 'kind'
  | 'name'
  | 'categoryId'
  | 'summary'
  | 'availability'
  | 'toolOsState'
  | 'schemaState'
  | 'schemaPolicy'
  | 'nextAction'
  | 'resident'
  | 'reflectEligible'
> & {
  reasons: ToolReasonRef[]
  activation: ToolActivationRef
  read: ToolReadRef
}

function summarizeReplacePage(card: ToolDiscoveryCard): ToolSpaceReplacePageDetail {
  return {
    id: card.id,
    kind: card.kind,
    name: card.name,
    categoryId: card.categoryId,
    summary: card.summary,
    availability: card.availability,
    toolOsState: card.toolOsState,
    schemaState: card.schemaState,
    schemaPolicy: card.schemaPolicy,
    nextAction: card.nextAction,
    resident: card.resident,
    reflectEligible: card.reflectEligible,
    reasons: card.reasons.map(summarizeReasonRef),
    activation: buildToolActivationRef(card),
    read: readRefForToolSpacePage(card),
  }
}

function summarizeReplacePages(
  ids: readonly string[],
  cardsById: ReadonlyMap<string, ToolDiscoveryCard>
): ToolSpaceReplacePageDetail[] {
  return [...new Set(ids)]
    .map((id) => cardsById.get(id))
    .filter(isPresent)
    .map(summarizeReplacePage)
}

const DeprecatedWorkspaceToolPageAliases: Readonly<Record<string, readonly string[]>> = {
  'tool:velaros_workspace_write': [
    'tool:velaros_workspace_prepare_edit',
    'tool:velaros_workspace_commit_edit',
  ],
  'tool:velaros_workspace_edit_file': [
    'tool:velaros_workspace_prepare_edit',
    'tool:velaros_workspace_commit_edit',
  ],
  'tool:velaros_workspace_run': ['tool:velaros_workspace_run_command'],
}

function resolveUnavailableTargetRecommendations(
  cardsById: ReadonlyMap<string, ToolDiscoveryCard>,
  unavailableIds: readonly string[]
): {
  recommendedPageIn: string[]
  recommendedTools: string[]
} {
  const recommendedPageIn: string[] = []
  const recommendedTools: string[] = []

  for (const unavailableId of unavailableIds) {
    for (const candidateId of DeprecatedWorkspaceToolPageAliases[unavailableId] ?? []) {
      const card = cardsById.get(candidateId)
      if (!card || card.kind !== 'tool') {
        continue
      }
      if (card.availability === 'visible') {
        recommendedTools.push(card.name)
        continue
      }
      if (card.availability === 'loadable' || card.availability === 'requires_approval') {
        recommendedPageIn.push(card.id)
      }
    }
  }

  return {
    recommendedPageIn: [...new Set(recommendedPageIn)],
    recommendedTools: [...new Set(recommendedTools)],
  }
}

function hasToolSpaceReason(
  details: readonly ToolSpaceReplacePageDetail[],
  layer: ToolDiscoveryReason['layer'],
  code: string
): boolean {
  return details.some((detail) =>
    detail.reasons.some((reason) => reason.layer === layer && reason.code === code)
  )
}

function resolveWorkspaceRootBootstrapRecommendation(
  cardsById: ReadonlyMap<string, ToolDiscoveryCard>,
  blockedDetails: readonly ToolSpaceReplacePageDetail[]
): {
  missingWorkspaceRoot: boolean
  recommendedPageIn: string[]
  recommendedTools: string[]
  userActionHint: Nullable<string>
} {
  const missingWorkspaceRoot = hasToolSpaceReason(blockedDetails, 'workspace', 'missing_root')
  if (!missingWorkspaceRoot) {
    return {
      missingWorkspaceRoot: false,
      recommendedPageIn: [],
      recommendedTools: [],
      userActionHint: null,
    }
  }

  const workspaceRootTool = cardsById.get('tool:workspace_roots')
  if (workspaceRootTool?.availability === 'visible') {
    return {
      missingWorkspaceRoot: true,
      recommendedPageIn: [],
      recommendedTools: ['workspace_roots'],
      userActionHint: null,
    }
  }
  if (
    workspaceRootTool &&
    (workspaceRootTool.availability === 'loadable' ||
      workspaceRootTool.availability === 'requires_approval')
  ) {
    return {
      missingWorkspaceRoot: true,
      recommendedPageIn: ['tool:workspace_roots'],
      recommendedTools: [],
      userActionHint: null,
    }
  }

  return {
    missingWorkspaceRoot: true,
    recommendedPageIn: [],
    recommendedTools: [],
    userActionHint: '需要用户提供一个真实项目目录，或先在界面中加入/切换 active workspace root。',
  }
}

function buildReplaceNextTurnHint(input: {
  preparedTools: readonly string[]
  enabledCapabilities: readonly ToolCategoryId[]
  requiresApprovalDetails: readonly ToolSpaceReplacePageDetail[]
  requiresUserActionDetails: readonly ToolSpaceReplacePageDetail[]
  skippedPageDetails: readonly ToolSpaceReplacePageDetail[]
  recommendedPageIn: readonly string[]
  recommendedTools: readonly string[]
  userActionHint: Nullable<string>
  missingWorkspaceRoot: boolean
}): string {
  if (input.missingWorkspaceRoot) {
    if (!input.recommendedTools.isEmpty) {
      return '检测到目标工具缺少 active workspace root；不要重复 page-in 原工具，也不要只发 acknowledge。下一步直接调用 workspace_roots(action=list/add/switch) 确认或进入用户项目 root；如果还没有有效项目路径，先向用户请求真实绝对路径。'
    }
    if (!input.recommendedPageIn.isEmpty) {
      return `检测到目标工具缺少 active workspace root；不要重复 page-in 原工具，也不要只发 acknowledge。先换入 ${input.recommendedPageIn.join(', ')}，下一轮用 workspace_roots(action=list/add/switch) 进入用户项目 root；如果还没有有效项目路径，先向用户请求真实绝对路径。`
    }
    return `检测到目标工具缺少 active workspace root；不要重复 page-in 原工具，也不要只发 acknowledge。${input.userActionHint ?? '请先让用户添加或切换工作区 root。'}`
  }

  if (!input.preparedTools.isEmpty || !input.enabledCapabilities.isEmpty) {
    return '工具页替换已记录；下一轮 AI SDK tools 会按动态工具空间预算暴露实际可调用工具 schema。'
  }

  if (!input.recommendedTools.isEmpty) {
    return `没有新的工具页被换入；目标页不可用。下一步直接调用 ${input.recommendedTools.join(', ')}，不要重复 page-in unavailable targets。`
  }

  if (!input.recommendedPageIn.isEmpty) {
    return `没有新的工具页被换入；目标页不可用。先 tool_replace(pageIn:${JSON.stringify(input.recommendedPageIn)}) 换入推荐页，下一轮调用真实工具；不要重复 page-in unavailable targets。`
  }

  if (!input.requiresApprovalDetails.isEmpty || !input.requiresUserActionDetails.isEmpty) {
    return '没有新的工具页被换入；请根据 requiresApprovalDetails / requiresUserActionDetails 的 reasons 处理授权、插件或用户动作。'
  }

  if (!input.skippedPageDetails.isEmpty) {
    return '没有新的工具页被换入；请查看 skippedPageDetails 的 reasons，并改用可见工具、换入推荐页或重新查询工具页。'
  }

  return '没有新的工具页被换入；请回到 tool_find/tool_page/tool_read 重新确认目标页。'
}

async function planToolSpaceReplacement(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReplaceSchema>,
  options: { apply: boolean }
) {
  ctx.abortSignal.throwIfAborted()

  const cards = buildToolDiscoveryCards(ctx)
  const cardsById = new Map(cards.map((card) => [card.id, card]))
  const pageIn = [...new Set(input.pageIn)]
  const pageOut = [...new Set(input.pageOut)]
  const missingPages = [...pageIn, ...pageOut].filter((id) => !cardsById.has(id))
  const preparedTools: string[] = []
  const pageOutTools: string[] = []
  const enabledCapabilities: ToolCategoryId[] = []
  const disabledCapabilities: ToolCategoryId[] = []
  const requiresApproval: string[] = []
  const requiresUserAction: string[] = []
  const skippedPages = [...missingPages]
  const pendingToolsAfterCapability: Array<{
    id: string
    name: string
    categoryId: ToolCategoryId
  }> = []

  for (const id of pageIn) {
    const card = cardsById.get(id)
    if (!card) {
      continue
    }
    // 已驻留/已启用的页 page-in 是 no-op：工具已可见、能力已启用，或插件已开启。
    // 注意：插件已启用时其 availability 也是 'visible'，必须先于下面的 plugin 分支判断，
    // 否则会把“已开启的插件”错误回报成 requiresUserAction。
    if (card.availability === 'visible') {
      continue
    }
    // 插件页与需要用户动作的页不静默开启，只回报用户动作需求。
    if (card.kind === 'plugin' || card.availability === 'requires_user_action') {
      requiresUserAction.push(id)
      continue
    }
    if (card.kind === 'capability') {
      if (card.availability !== 'requires_approval' && card.availability !== 'loadable') {
        skippedPages.push(id)
        continue
      }
      enabledCapabilities.push(...expandWorkspaceBundleInCategoryList([card.categoryId]))
      continue
    }
    if (card.kind === 'tool') {
      if (card.availability === 'loadable') {
        if (
          !ctx.codingSession.hasToolCategoryAccess(card.categoryId) &&
          !isPluginBackedToolCategory(card.categoryId)
        ) {
          pendingToolsAfterCapability.push({
            id,
            name: card.name,
            categoryId: card.categoryId,
          })
          enabledCapabilities.push(...expandWorkspaceBundleInCategoryList([card.categoryId]))
        } else {
          preparedTools.push(card.name)
        }
        continue
      }
      if (card.availability === 'requires_approval') {
        pendingToolsAfterCapability.push({
          id,
          name: card.name,
          categoryId: card.categoryId,
        })
        enabledCapabilities.push(...expandWorkspaceBundleInCategoryList([card.categoryId]))
        continue
      }
      skippedPages.push(id)
    }
  }

  const categoriesToEnable = [
    ...new Set(enabledCapabilities.filter((categoryId) => !isPluginBackedToolCategory(categoryId))),
  ]
  enabledCapabilities.length = 0
  if (!categoriesToEnable.isEmpty) {
    if (ctx.requestToolCategoryAccess) {
      if (options.apply) {
        const result = await ctx.requestToolCategoryAccess(categoriesToEnable, input.reason)
        enabledCapabilities.push(...result.enabledCategories)
        if (!result.approved) {
          requiresApproval.push(...pageIn.filter((id) => id.startsWith('capability:')))
        }
      } else {
        enabledCapabilities.push(...categoriesToEnable)
      }
    } else {
      if (options.apply) {
        ctx.codingSession.enableToolCategories(categoriesToEnable, input.reason)
      }
      enabledCapabilities.push(...categoriesToEnable)
    }
  }

  const enabledCapabilitySet = new Set(enabledCapabilities)
  for (const pending of pendingToolsAfterCapability) {
    if (enabledCapabilitySet.has(pending.categoryId)) {
      preparedTools.push(pending.name)
      continue
    }
    requiresApproval.push(pending.id)
  }

  if (!preparedTools.isEmpty && options.apply) {
    ctx.codingSession.enableToolNames(preparedTools, input.reason)
  }

  for (const id of pageOut) {
    const card = cardsById.get(id)
    if (!card) {
      continue
    }
    if (card.kind === 'tool') {
      pageOutTools.push(card.name)
      continue
    }
    if (card.kind === 'capability') {
      const categories = expandWorkspaceBundleInCategoryList([card.categoryId])
      const protectedCategories = protectedCategoryIds(categories)
      const toDisable = categories.filter((categoryId) => !protectedCategories.includes(categoryId))
      if (!toDisable.isEmpty) {
        disabledCapabilities.push(...toDisable)
      }
      skippedPages.push(...protectedCategories.map((categoryId) => `capability:${categoryId}`))
      continue
    }
    requiresUserAction.push(id)
  }

  if (!disabledCapabilities.isEmpty && options.apply) {
    ctx.codingSession.disableToolCategories([...new Set(disabledCapabilities)], input.reason)
  }
  if (!pageOutTools.isEmpty && options.apply) {
    ctx.codingSession.disableToolNames?.([...new Set(pageOutTools)], input.reason)
  }

  const requiresApprovalDetails = summarizeReplacePages(requiresApproval, cardsById)
  const requiresUserActionDetails = summarizeReplacePages(requiresUserAction, cardsById)
  const skippedPageDetails = summarizeReplacePages(skippedPages, cardsById)
  const unavailableTargetDetails = skippedPageDetails
  const bootstrapRecommendation = resolveWorkspaceRootBootstrapRecommendation(cardsById, [
    ...requiresUserActionDetails,
    ...skippedPageDetails,
  ])
  const unavailableTargetRecommendation = resolveUnavailableTargetRecommendations(
    cardsById,
    skippedPages
  )
  const recommendedPageIn = [
    ...new Set([
      ...bootstrapRecommendation.recommendedPageIn,
      ...unavailableTargetRecommendation.recommendedPageIn,
    ]),
  ]
  const recommendedTools = [
    ...new Set([
      ...bootstrapRecommendation.recommendedTools,
      ...unavailableTargetRecommendation.recommendedTools,
    ]),
  ]
  const preparedToolSet = new Set(preparedTools)
  const enabledCapabilitySetForResult = new Set(enabledCapabilities)

  return {
    op: 'replace' as const,
    pageIn,
    pageOut,
    preparedTools: [...new Set(preparedTools)],
    pageOutTools: [...new Set(pageOutTools)],
    enabledCapabilities: [...new Set(enabledCapabilities)],
    disabledCapabilities: [...new Set(disabledCapabilities)],
    requiresApproval: [...new Set(requiresApproval)],
    requiresUserAction: [...new Set(requiresUserAction)],
    requiresApprovalDetails,
    requiresUserActionDetails,
    skippedPages: [...new Set(skippedPages)],
    skippedPageDetails,
    unavailableTargets: [...new Set(skippedPages)],
    unavailableTargetDetails,
    recommendedPageIn,
    recommendedTools,
    userActionHint: bootstrapRecommendation.userActionHint,
    blockedBy: [
      ...new Set(
        [...requiresApprovalDetails, ...requiresUserActionDetails, ...skippedPageDetails].flatMap(
          (detail) => detail.reasons.map((reason) => `${reason.layer}.${reason.code}`)
        )
      ),
    ],
    effectiveTurn: 'next' as const,
    activeThisTurn: false,
    nextTurnHint: buildReplaceNextTurnHint({
      preparedTools: [...preparedToolSet],
      enabledCapabilities: [...enabledCapabilitySetForResult],
      requiresApprovalDetails,
      requiresUserActionDetails,
      skippedPageDetails,
      recommendedPageIn,
      recommendedTools,
      userActionHint: bootstrapRecommendation.userActionHint,
      missingWorkspaceRoot: bootstrapRecommendation.missingWorkspaceRoot,
    }),
    message: options.apply
      ? 'ContextOS 工具页替换已处理。'
      : 'ContextOS 工具页替换计划已生成；dry-run 未改变会话工具状态。',
  }
}

export async function replaceToolSpacePages(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReplaceSchema>
) {
  return planToolSpaceReplacement(ctx, input, { apply: true })
}

async function previewToolSpacePagesReplacement(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReplaceSchema>
) {
  return planToolSpaceReplacement(ctx, input, { apply: false })
}

export async function runToolSpace(ctx: ToolContext, input: z.output<typeof toolSpaceSchema>) {
  if (input.op === 'find') {
    return searchToolDiscoveryCards(ctx, input)
  }
  if (input.op === 'page') {
    return pageToolDiscoveryCards(ctx, input)
  }
  if (input.op === 'map') {
    return mapToolDiscoveryCards(ctx, input)
  }
  if (input.op === 'read') {
    return describeToolDiscoveryCards(ctx, input)
  }

  return replaceToolSpacePages(ctx, input)
}

export async function runToolBatch(
  ctx: ToolContext,
  input: z.output<typeof toolBatchMethodSchema>
) {
  ctx.abortSignal.throwIfAborted()
  const resolved = resolveToolBatchTargets(ctx, input)
  const dryRun = input.dryRun || input.action === 'plan'
  const matchedPages = resolved.matchedCards.map(summarizeToolBatchPage)
  const groupedByCategory = groupToolBatchPages(resolved.matchedCards, input.maxToolsPerCategory)

  if (input.action === 'read') {
    const readIds = uniqueToolSpaceIds([
      ...resolved.explicitPageIds,
      ...resolved.matchedCards.map((card) => card.id),
    ]).slice(0, 12)
    const readResult = describeToolDiscoveryCards(
      ctx,
      toolSpaceReadSchema.parse({
        op: 'read',
        ids: readIds,
        detail: input.detail,
      })
    )

    return {
      action: input.action,
      dryRun,
      filters: summarizeToolBatchFilters(input, resolved),
      matchedPages,
      groupedByCategory,
      resolvedPageIn: resolved.resolvedPageIn,
      resolvedPageOut: resolved.resolvedPageOut,
      missingPageIds: resolved.missingPageIds,
      readResult,
      blockedBy: [],
      nextTurnHint:
        readResult.missingIds.isEmpty
          ? '已批量读取工具页详情；需要换入多个工具时下一步用 tool_batch(action:"import" 或 "replace")。'
          : '部分工具页 id 不存在；请用 tool_batch(action:"discover") 或 tool_find 重新定位。',
      message: 'ContextOS 批量工具页读取已处理。',
    }
  }

  if (input.action === 'discover') {
    return {
      action: input.action,
      dryRun,
      filters: summarizeToolBatchFilters(input, resolved),
      queryResults: resolved.queryResults,
      matchedPages,
      groupedByCategory,
      resolvedPageIn: resolved.resolvedPageIn,
      resolvedPageOut: resolved.resolvedPageOut,
      missingPageIds: resolved.missingPageIds,
      blockedBy: [],
      nextTurnHint:
        '这是批量发现结果；需要读取 schema 时用 tool_batch(action:"read")，需要下一轮暴露工具时用 tool_batch(action:"import" 或 "replace")。',
      message: 'ContextOS 批量工具发现已处理。',
    }
  }

  const shouldPlanReplacement =
    input.action === 'plan' ||
    input.action === 'import' ||
    input.action === 'replace' ||
    input.action === 'remove'

  if (shouldPlanReplacement) {
    const replaceInput = toolSpaceReplaceSchema.parse({
      op: 'replace',
      pageIn: input.action === 'remove' ? [] : resolved.resolvedPageIn,
      pageOut: input.action === 'import' ? [] : resolved.resolvedPageOut,
      reason: input.reason,
    })
    const replaceResult =
      dryRun || input.action === 'plan'
        ? await previewToolSpacePagesReplacement(ctx, replaceInput)
        : await replaceToolSpacePages(ctx, replaceInput)

    return {
      action: input.action,
      dryRun,
      filters: summarizeToolBatchFilters(input, resolved),
      queryResults: resolved.queryResults,
      matchedPages,
      groupedByCategory,
      resolvedPageIn: replaceInput.pageIn,
      resolvedPageOut: replaceInput.pageOut,
      missingPageIds: resolved.missingPageIds,
      replaceResult,
      blockedBy: replaceResult.blockedBy,
      nextTurnHint: replaceResult.nextTurnHint,
      message:
        dryRun || input.action === 'plan'
          ? 'ContextOS 批量工具计划已生成；未改变会话工具状态。'
          : 'ContextOS 批量工具替换已处理。',
    }
  }

  return {
    action: input.action,
    dryRun,
    filters: summarizeToolBatchFilters(input, resolved),
    queryResults: resolved.queryResults,
    matchedPages,
    groupedByCategory,
    resolvedPageIn: resolved.resolvedPageIn,
    resolvedPageOut: resolved.resolvedPageOut,
    missingPageIds: resolved.missingPageIds,
    blockedBy: [],
    nextTurnHint: 'tool_batch 已解析批量目标；批量替换会在后续任务实现。',
    message: 'ContextOS 批量工具管理已处理。',
  }
}
