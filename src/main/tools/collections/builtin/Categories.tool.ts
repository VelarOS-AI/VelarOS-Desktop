import { type z } from 'zod'

import { defineVelaTool } from '../../ToolTypes'

import {
  parseToolSpaceQueryMethodInput,
  runToolSpace,
  toolSpaceQueryMethodSchema,
  toolSpaceReadMethodSchema,
  toolSpaceReplaceMethodSchema,
  toolSpaceSchema,
} from './Categories'

const toolSpaceMap = defineVelaTool<z.input<typeof toolSpaceQueryMethodSchema>>({
  name: 'tool_map',
  role: 'control',
  category: 'general',
  // 工具地图就是模型当下要读的内容：禁止 page-out 成 payload 引用，否则模型还得
  // recall_context 召回，白白多花轮次（见 debug：tool_map→卸载→recall）。
  outputInline: true,
  summary:
    'ContextOS 统一查询入口：按分类展开工具地图，也可用 op=find/page/read 查询工具页状态。',
  suitable: [
    '需要查看系统所有工具/能力的状态清单和完整工具名索引。',
    '需要按任务短语搜索工具页，或分页读取工具页状态。',
    '需要知道某一类能力如何激活，而不是逐个猜工具。',
    '工具找不到或被拦截后，需要先建立全局工具地图。',
  ],
  forbidden: ['不要用它执行目标工具；它只返回工具地图和激活路径。'],
  protocol: [
    '默认或 op="map"：按分类分页；page.nextCursor 非空时继续调用 tool_map(cursor: nextCursor)。',
    'op="find"：按 query 搜索工具页；op="page"：平铺分页；op="read"：读取指定工具页详情。',
    'map 下每个 category 返回完整 toolNames；详细状态页仍按 maxToolsPerCategory 展开。',
    '每个 category 头部包含 capability 页，可用 tool_replace 一类激活。',
    '每个 tool 页包含 toolOsState 与 activation：resident 可直接调用，loadable 按 activation.method 换入，needs_setup 先处理 dependencies。',
  ],
  usage: [
    '查全局或分类时省略 op；按意图搜索时传 op="find" 和 query；用 domainIds/toolOsStates 缩小范围；判断下一步优先读 toolOsState。',
  ],
  examples: [
    { kind: 'all', domainIds: ['workspace'], toolOsStates: ['loadable'] },
    { op: 'find', query: 'workspace read', domainIds: ['workspace'] },
    { kind: 'tool', domainIds: ['research'], toolOsStates: ['loadable'] },
  ],
  notes: [
    '这是首选查询入口：先看结构化状态清单、依赖关系和一类激活路径，再决定是否 tool_replace。',
    '只列出当前工作区（项目/浏览器/系统）的工具——三套工作区互相隔离，其他工作区的工具不会在这里出现，也无法 tool_replace 换入。需要其他工作区能力时：① 用 dispatch_agent 派子 agent 到目标工作区（kind=project/browser/system，无需用户批准、自动续跑）；② 工作主体确实要转移时，用 workspace_switch_root 申请整体切换（需用户批准）。',
  ],
  schema: toolSpaceQueryMethodSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const parsed = parseToolSpaceQueryMethodInput(input)
    return runToolSpace(ctx, parsed)
  },
})

const toolSpaceRead = defineVelaTool<z.input<typeof toolSpaceReadMethodSchema>>({
  name: 'tool_read',
  role: 'control',
  category: 'general',
  // 同 tool_map：工具页详情是模型当下要读的内容，禁止 page-out。
  outputInline: true,
  summary: '内部读取指定工具页详情；当前不作为主模型工具空间入口。',
  suitable: [
    '内部诊断或兼容路径需要确认某个工具页的风险标签、底层能力、reasons 和激活路径。',
  ],
  forbidden: [
    '主模型缺少能力时不要走该工具；应使用 tool_map 查询并用 tool_replace 换入，让真实工具 schema 在下一轮暴露。',
    '不要在没有 inputSchema 时猜参数；能力状态和运行前置优先以工具页 toolOsState 和 activation 为准。',
  ],
  protocol: ['detail="schema_preview" 时，具体工具页会尽量返回 inputSchema；说明较长时再读 full。'],
  usage: ['传 ids；id 优先来自 tool_map。'],
  examples: [{ ids: ['tool:ws_read'], detail: 'schema_preview' }],
  notes: ['read 只保留给内部/兼容诊断，不改变动态工具空间。'],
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
    'capability:workspace 或 workspace 工具需要 active workspace root；没有 root 时会返回 requiresUserActionDetails 并建议 workspace_roots、workspace_add_root、workspace_switch_root。',
    'requiresUserActionDetails / requiresApprovalDetails 会说明阻塞原因和下一步。',
  ],
  usage: ['传 pageIn/pageOut 和 reason。'],
  examples: [
    { pageIn: ['capability:workspace'], reason: '需要进入完整工作区能力' },
    { pageIn: ['tool:ws_read'], reason: '需要连续读取项目文件' },
  ],
  notes: [
    'replace 只调整工具页驻留/能力状态；实际工具调用发生在下一轮真实工具 schema 暴露之后。',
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
  tool_map: toolSpaceMap,
  tool_read: toolSpaceRead,
  tool_replace: toolSpaceReplace,
}

export { categoriesTools }
