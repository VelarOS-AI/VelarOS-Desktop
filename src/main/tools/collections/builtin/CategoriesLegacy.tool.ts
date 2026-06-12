import { z } from 'zod'

import { defineVelaTool } from '../../ToolTypes'

import {
  runToolBatch,
  runToolSpace,
  toolBatchMethodSchema,
  toolSpaceFindMethodSchema,
  toolSpacePageMethodSchema,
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

const toolRequestSchema = z
  .object({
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
  })
  .strict()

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
      intent: '需要检查并修改工作区文件',
      operations: ['read', 'edit'],
      targets: ['src/main/agent'],
      reason: '用户要求实现代码改动',
    },
  ],
  notes: ['成功提交不代表同轮工具已经可见；等待下一轮工具分配器提示。'],
  schema: toolRequestSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const request = toolRequestSchema.parse(input)
    const enqueueRequest = ctx.codingSession?.enqueueToolAllocatorRequest
    if (!enqueueRequest) return {
        queued: false,
        pendingRequests: 0,
        request,
        nextTurnHint:
          '当前会话不支持工具申请；请直接使用本轮已经可见的工具，或向用户说明缺少工具分配能力。',
      }

    const pendingRequests = enqueueRequest.call(ctx.codingSession, request)
    return {
      queued: isNumber(pendingRequests),
      pendingRequests: pendingRequests ?? 0,
      request,
      nextTurnHint: '工具申请已提交；下一轮模型请求前由工具分配器发放可用工具或返回阻塞原因。',
    }
  },
})

const toolBatch = defineVelaTool<z.input<typeof toolBatchMethodSchema>>({
  name: 'tool_batch',
  role: 'control',
  category: 'general',
  summary: '批量管理 ContextOS 工具页：批量发现、计划、导入、替换和移除工具能力。',
  suitable: [
    '需要一次性按分类导入一组工具。',
    '需要按多个任务意图批量发现工具。',
    '需要先 dry-run 查看工具换入/移除影响。',
  ],
  forbidden: ['不要用它执行目标工具；批量导入后仍在下一轮调用真实工具。'],
  protocol: [
    'action="discover" 批量查看候选页，不返回目标工具参数 schema。',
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
    '主流程优先使用 tool_map 的 op=find/page/read；本工具仅保留批量兼容路径。',
  ],
  schema: toolBatchMethodSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => runToolBatch(ctx, toolBatchMethodSchema.parse(input)),
})

const toolSpaceFind = defineVelaTool<z.input<typeof toolSpaceFindMethodSchema>>({
  name: 'tool_find',
  role: 'control',
  category: 'general',
  summary: '按意图搜索 ContextOS 工具页，返回状态、功能摘要和激活方法。',
  suitable: ['按任务短语、工具名、能力名查找候选工具页。'],
  forbidden: ['不要用它执行目标工具。'],
  protocol: [
    '返回页 id 后，用 tool_replace 激活/换入，让下一轮暴露真实工具 schema。',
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

const legacyCategoriesTools = {
  tool_request: toolRequest,
  tool_batch: toolBatch,
  tool_find: toolSpaceFind,
  tool_page: toolSpacePage,
}

export { legacyCategoriesTools }
