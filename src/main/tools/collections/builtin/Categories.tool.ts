import { z } from 'zod'

import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'

import type { ToolCategoryId } from '@shared/types'

import { defineVelaTool } from '../../ToolTypes'

import {
  runToolBatch,
  runToolSpace,
  toolBatchMethodSchema,
  toolSpaceFindMethodSchema,
  toolSpaceMapMethodSchema,
  toolSpacePageMethodSchema,
  toolSpaceReadMethodSchema,
  toolSpaceReplaceMethodSchema,
  toolSpaceSchema,
} from './Categories'

const toolAllocatorOperationSchema = z.enum([
  'read',
  'edit',
  'execute',
  'web',
  'browser',
  'office',
  'memory',
  'knowledge',
  'system',
  'code-intelligence',
  'workspace',
])

const toolRequestSchema = z.object({
  intent: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe('需要工具分配器满足的能力意图；描述要完成什么，不要猜具体工具 schema。'),
  operations: z
    .array(toolAllocatorOperationSchema)
    .min(1)
    .max(8)
    .describe('需要的能力类型；工具分配器会映射到实际工具分类并在下一轮发放。'),
  targets: z
    .array(z.string().trim().min(1).max(500))
    .max(12)
    .default([])
    .describe('可选目标路径、网址、产物类型或系统对象，用于帮助工具分配器判断范围。'),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe('为什么当前基础工具不足以完成任务。'),
}).strict()

const toolListNameCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions).sort() as [ToolCategoryId, ...ToolCategoryId[]]
)

const toolListNamesSchema = z.object({
  scope: z
    .enum(['catalog', 'all', 'enabled'])
    .default('catalog')
    .describe('列名范围：catalog=注册目录，all=当前运行态可用全集，enabled=本轮可执行工具。'),
  categoryIds: z
    .array(toolListNameCategorySchema)
    .max(12)
    .default([])
    .describe('只返回这些分类的工具名；省略时返回指定 scope 的全部工具名。'),
}).strict()

type ToolListNamesInput = z.output<typeof toolListNamesSchema>

function runToolListNames(ctx: any, input: ToolListNamesInput) {
  const categoryFilter = new Set<ToolCategoryId>(input.categoryIds)
  const tools = typeof ctx.listTools === 'function'
    ? ctx.listTools(input.scope)
    : (ctx.listToolCategories?.(input.scope) ?? []).flatMap((entry: any) =>
        (entry.tools ?? []).map((tool: any) => ({
          ...tool,
          categoryId: tool.categoryId ?? entry.category?.id,
        }))
      )
  const filtered = tools.filter((tool: any) => {
    if (!tool?.name) return false
    if (categoryFilter.size === 0) return true
    return categoryFilter.has(tool.categoryId)
  })
  const toolNames = [...new Set(filtered.map((tool: any) => String(tool.name)))]

  return {
    scope: input.scope,
    categoryIds: input.categoryIds,
    total: toolNames.length,
    toolNames,
  }
}

const toolRequest = defineVelaTool<z.input<typeof toolRequestSchema>>({
  name: 'tool_request',
  role: 'control',
  category: 'general',
  summary: '向会话工具分配器申请下一轮需要的工具能力。',
  suitable: [
    '当前基础工具不足，需要读文件、改文件、联网、浏览器、Office、记忆或系统能力。',
    '模型发现缺少能力时，用它申请分类，不要反复猜不可见工具名。',
  ],
  forbidden: [
    '不要用它执行目标工具；它只提交下一轮工具租约申请。',
    '同一未满足申请不要连续反复提交；工具分配器会熔断并要求排查。',
  ],
  protocol: [
    '提交 intent、operations、reason。',
    '工具分配器会在下一轮模型请求前发放可用工具，或返回缺实现/缺前置条件/熔断提示。',
  ],
  usage: ['传 operations，例如 read/edit/execute/web/browser/office/memory/system。'],
  examples: [
    {
      intent: 'Need to inspect and edit workspace files',
      operations: ['read', 'edit'],
      targets: ['src/main/agent'],
      reason: 'User asked for an implementation change',
    },
  ],
  notes: ['成功提交不代表同轮工具已经可见；等待下一轮工具分配器提示。'],
  schema: toolRequestSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const request = toolRequestSchema.parse(input)
    const pendingRequests = ctx.codingSession?.enqueueToolAllocatorRequest?.(request)
    return {
      queued: typeof pendingRequests === 'number',
      pendingRequests: pendingRequests ?? 0,
      request,
      nextTurnHint: '工具申请已提交；下一轮模型请求前由工具分配器发放可用工具或返回阻塞原因。',
    }
  },
})

const toolListNames = defineVelaTool<z.input<typeof toolListNamesSchema>>({
  name: 'tool_list_names',
  role: 'control',
  category: 'general',
  summary: '列出工具名和分类范围，不返回工具 schema 或长描述。',
  suitable: [
    '只需要确认系统有哪些工具名。',
    '需要低成本查看 catalog/all/enabled 范围而不读取完整工具说明。',
  ],
  forbidden: ['不要用它确认参数 schema；需要参数契约时应向工具分配器申请能力或读取工具内容。'],
  protocol: ['返回 toolNames，不包含 inputSchema、description 或 examples。'],
  usage: ['传 scope；可选 categoryIds 过滤。'],
  examples: [{ scope: 'catalog', categoryIds: ['workspace-inspect'] }],
  notes: ['该工具只给主模型一个名字索引，避免重新引入大工具描述上下文。'],
  schema: toolListNamesSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => runToolListNames(ctx, toolListNamesSchema.parse(input)),
})

const toolBatch = defineVelaTool<z.input<typeof toolBatchMethodSchema>>({
  name: 'tool_batch',
  role: 'control',
  category: 'general',
  summary: '批量管理 ContextOS 工具页：批量发现、读取、导入、替换和移除工具能力。',
  suitable: [
    '需要一次性按分类导入一组工具。',
    '需要按多个任务意图批量发现工具。',
    '需要先 dry-run 查看工具换入/移除影响。',
  ],
  forbidden: ['不要用它执行目标工具；批量导入后仍在下一轮调用真实工具。'],
  protocol: [
    'action="discover" 批量查看候选页。',
    'action="plan" 或 dryRun=true 只计划，不改变会话状态。',
    'action="import"/"replace"/"remove" 复用 tool_replace 的 next-turn 工具驻留规则。',
  ],
  usage: [
    '传 action、reason，并用 domainIds/toolOsStates、queries 或 pageIds 指定批量目标。',
  ],
  examples: [
    {
      action: 'discover',
      domainIds: ['workspace'],
      toolOsStates: ['loadable'],
      reason: '批量查看可换入的工作区工具',
    },
    {
      action: 'plan',
      queries: ['workspace read', 'run commands'],
      reason: '先查看需要导入哪些工具',
    },
  ],
  notes: [
    '批量导入不绕过插件、workspace root、运行态或高风险审批；requiresUserActionDetails 会返回阻塞项。',
    '连续使用工具时优先 tool_batch；只查一个工具时可继续用 tool_find/tool_read。',
  ],
  schema: toolBatchMethodSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => runToolBatch(ctx, toolBatchMethodSchema.parse(input)),
})

const toolSpaceMap = defineVelaTool<z.input<typeof toolSpaceMapMethodSchema>>({
  name: 'tool_map',
  role: 'control',
  category: 'general',
  summary: '结构化展开 ContextOS 系统工具地图：按分类返回状态、功能摘要和一类激活方法。',
  suitable: [
    '需要查看系统所有工具/能力的状态清单。',
    '需要知道某一类能力如何激活，而不是逐个猜工具。',
    '工具找不到或被拦截后，需要先建立全局工具地图。',
  ],
  forbidden: ['不要用它执行目标工具；它只返回工具地图和激活路径。'],
  protocol: [
    '地图按分类分页；page.nextCursor 非空时继续调用 tool_map(cursor: nextCursor)。',
    '每个 category 头部包含 capability 页，可用 tool_replace 一类激活。',
    '每个 tool 页包含 toolOsState 与 activation：resident 可直接调用，loadable 按 activation.method 换入/反射，needs_setup 先处理 dependencies。',
  ],
  usage: [
    '默认展开工具地图第一页；可用 cursor 续页，也可用 domainIds/toolOsStates、kind 缩小范围；判断下一步优先读 toolOsState。',
  ],
  examples: [
    { kind: 'all', domainIds: ['workspace'], toolOsStates: ['loadable'] },
    { kind: 'tool', domainIds: ['research'], toolOsStates: ['loadable'] },
  ],
  notes: [
    '这是首选入口：先看结构化状态清单、依赖关系和一类激活路径，再决定 read/replace/reflect。',
  ],
  schema: toolSpaceMapMethodSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) =>
    runToolSpace(
      ctx,
      toolSpaceSchema.parse({ op: 'map', ...toolSpaceMapMethodSchema.parse(input) })
    ),
})

const toolSpaceFind = defineVelaTool<z.input<typeof toolSpaceFindMethodSchema>>({
  name: 'tool_find',
  role: 'control',
  category: 'general',
  summary: '按意图搜索 ContextOS 工具页，返回状态、功能摘要和激活方法。',
  suitable: ['按任务短语、工具名、能力名查找候选工具页。'],
  forbidden: ['不要用它执行目标工具。'],
  protocol: [
    '返回页 id 后，用 tool_read 看 schema，或用 tool_replace 激活/换入。',
    'page.nextCursor 非空时继续调用 tool_find(cursor: nextCursor)。',
  ],
  usage: [
    '传 query；需要包含隐藏/未启用工具时省略状态过滤或用 toolOsStates 指定 resident/loadable/needs_setup/unavailable；可用 domainIds 缩小 ToolOS v2 范围；结果多时用 cursor 续页；判断下一步优先读 toolOsState。',
  ],
  examples: [
    { query: 'read files', domainIds: ['workspace'], toolOsStates: ['loadable'] },
    { query: 'browser screenshot', domainIds: ['browser'], toolOsStates: ['needs_setup'] },
  ],
  notes: ['找不到工具或被拦截时优先放宽 toolOsStates 或切换 domainIds，不要重复调用失败工具。'],
  schema: toolSpaceFindMethodSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) =>
    runToolSpace(
      ctx,
      toolSpaceSchema.parse({ op: 'find', ...toolSpaceFindMethodSchema.parse(input) })
    ),
})

const toolSpacePage = defineVelaTool<z.input<typeof toolSpacePageMethodSchema>>({
  name: 'tool_page',
  role: 'control',
  category: 'general',
  summary: '分页读取 ContextOS 工具页表，适合扫描大量工具的状态与摘要。',
  suitable: ['需要平铺分页扫描工具页。'],
  forbidden: ['需要按分类看全局状态时优先用 tool_map。'],
  protocol: ['用 cursor 继续下一页；每页返回 activation 和 statusSummary。'],
  usage: ['传 domainIds/toolOsStates、kind、limit；第一页省略 cursor。'],
  examples: [{ kind: 'tool', domainIds: ['workspace'], toolOsStates: ['loadable'], limit: 40 }],
  notes: ['适合低成本扫描；需要按能力理解依赖时优先 tool_map。'],
  schema: toolSpacePageMethodSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) =>
    runToolSpace(
      ctx,
      toolSpaceSchema.parse({ op: 'page', ...toolSpacePageMethodSchema.parse(input) })
    ),
})

const toolSpaceRead = defineVelaTool<z.input<typeof toolSpaceReadMethodSchema>>({
  name: 'tool_read',
  role: 'control',
  category: 'general',
  summary: '读取指定工具页详情；具体工具页可返回权威 inputSchema 调用契约。',
  suitable: [
    '准备 tool_reflect 一次性调用前读取 schema_preview。',
    '确认某个工具页的风险标签、底层能力、reasons 和激活路径。',
  ],
  forbidden: ['不要在没有 inputSchema 时猜参数；能力状态和运行前置优先以工具页 toolOsState 和 activation 为准。'],
  protocol: ['detail="schema_preview" 时，具体工具页会尽量返回 inputSchema；说明较长时再读 full。'],
  usage: ['传 ids；id 来自 tool_map/tool_find/tool_page。'],
  examples: [{ ids: ['tool:velaros_workspace_read'], detail: 'schema_preview' }],
  notes: ['read 只读取说明和 schema，不改变动态工具空间。'],
  schema: toolSpaceReadMethodSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) =>
    runToolSpace(
      ctx,
      toolSpaceSchema.parse({ op: 'read', ...toolSpaceReadMethodSchema.parse(input) })
    ),
})

const toolSpaceReplace = defineVelaTool<z.input<typeof toolSpaceReplaceMethodSchema>>({
  name: 'tool_replace',
  role: 'control',
  category: 'general',
  summary: '换入/换出工具页，或按 capability 一类激活能力；影响后续 AI SDK tools 暴露。',
  suitable: [
    '需要一类激活 capability:*。',
    '需要把 loadable 工具换入可见工具空间供连续调用。',
    '需要 page-out 不再使用的工具页。',
  ],
  forbidden: ['不要用它执行目标工具；replace 后下一轮再调用真实工具。'],
  protocol: [
    'pageIn 可传 tool:* 或 capability:*；capability:* 表示一类激活。',
    'requiresUserActionDetails / requiresApprovalDetails 会说明阻塞原因和下一步。',
  ],
  usage: ['传 pageIn/pageOut 和 reason。'],
  examples: [
    { pageIn: ['capability:workspace'], reason: '需要进入完整工作区能力' },
    { pageIn: ['tool:velaros_workspace_read'], reason: '需要连续读取项目文件' },
  ],
  notes: [
    'replace 只调整工具页驻留/能力状态；实际工具调用发生在下一轮或由 tool_reflect 一次性完成。',
  ],
  schema: toolSpaceReplaceMethodSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) =>
    runToolSpace(
      ctx,
      toolSpaceSchema.parse({ op: 'replace', ...toolSpaceReplaceMethodSchema.parse(input) })
    ),
})

const categoriesTools = {
  tool_request: toolRequest,
  tool_list_names: toolListNames,
  tool_batch: toolBatch,
  tool_map: toolSpaceMap,
  tool_find: toolSpaceFind,
  tool_page: toolSpacePage,
  tool_read: toolSpaceRead,
  tool_replace: toolSpaceReplace,
}

export { categoriesTools }
