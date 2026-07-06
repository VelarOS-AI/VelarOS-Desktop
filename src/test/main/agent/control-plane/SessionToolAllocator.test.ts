/**
 * @test-meta
 * title: Session tool allocator
 * summary: 主进程 · 智能体：验证会话工具分配器按需发放工具、保留基础驻留工具并拦截重复申请。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SessionToolAllocator } from '@velaros/agent-runtime'
import type { ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

function descriptor(name: string, categoryId: ToolCategoryId): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    permissions: [],
    categoryId,
    systemEnabled: true,
  }
}

type CountedArrayMethod = 'map' | 'filter' | 'flatMap'

function countArrayHelperCalls<T>(
  array: T[],
  methods: readonly CountedArrayMethod[]
): Record<CountedArrayMethod, number> {
  const counters: Record<CountedArrayMethod, number> = {
    map: 0,
    filter: 0,
    flatMap: 0,
  }

  for (const method of methods) {
    const original = Array.prototype[method] as unknown as (
      this: T[],
      ...args: unknown[]
    ) => unknown
    Object.defineProperty(array, method, {
      configurable: true,
      value: function countedArrayHelper(this: T[], ...args: unknown[]) {
        counters[method] += 1
        return original.apply(this, args)
      },
    })
  }

  return counters
}

const runtimeToolCategories = [
  {
    category: { id: 'general' as ToolCategoryId },
    tools: [
      descriptor('tool_map', 'general'),
      descriptor('tool_replace', 'general'),
      descriptor('tool_read', 'general'),
      descriptor('workspace_roots', 'general'),
      descriptor('show_user_action_cards', 'general'),
    ],
  },
  {
    category: { id: 'system-control' as ToolCategoryId },
    tools: [descriptor('bash', 'system-control')],
  },
  {
    category: { id: 'workspace-inspect' as ToolCategoryId },
    tools: [descriptor('ws_read', 'workspace-inspect')],
  },
  {
    category: { id: 'workspace-edit' as ToolCategoryId },
    tools: [descriptor('ws_apply_edit', 'workspace-edit')],
  },
  {
    category: { id: 'web' as ToolCategoryId },
    tools: [descriptor('web_search', 'web')],
  },
  {
    category: { id: 'office' as ToolCategoryId },
    tools: [descriptor('create_word_document', 'office')],
  },
  {
    category: { id: 'memory' as ToolCategoryId },
    tools: [descriptor('save_memory', 'memory')],
  },
]

test('allocator keeps baseline tools resident before task-specific grants', async () => {
  const allocator = new SessionToolAllocator()

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '你好',
    requests: [],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.baselineToolNames, [
    'tool_map',
    'tool_replace',
    'workspace_roots',
    'show_user_action_cards',
    'bash',
  ])
  assert.deepEqual(plan.grantedCategoryIds, [])
  assert.deepEqual(plan.grantedToolNames, plan.baselineToolNames)
})

test('allocator grants workspace inspect and edit categories from an explicit request', async () => {
  const allocator = new SessionToolAllocator()

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '修改文件并检查 diff',
    requests: [
      {
        intent: 'Need to inspect and edit workspace files',
        operations: ['read', 'edit'],
        reason: 'User asked for a code change',
      },
    ],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.grantedCategoryIds, ['workspace-inspect', 'workspace-edit'])
  assert.ok(plan.grantedToolNames.includes('ws_read'))
  assert.ok(plan.grantedToolNames.includes('ws_apply_edit'))
  assert.deepEqual(plan.deniedRequests, [])
})

test('allocator keeps deterministic grants self-contained', async () => {
  const allocator = new SessionToolAllocator()

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '读取工作区文件',
    requests: [
      {
        intent: 'Need workspace inspection',
        operations: ['read'],
        reason: 'User asked to inspect code',
      },
    ],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.advisor, { called: false })
  assert.deepEqual(plan.grantedCategoryIds, ['workspace-inspect'])
  assert.ok(plan.grantedToolNames.includes('ws_read'))
})

test('allocator reports unimplemented capabilities without granting phantom tools', async () => {
  const allocator = new SessionToolAllocator()

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '控制浏览器截图',
    requests: [
      {
        intent: 'Need browser automation',
        operations: ['browser'],
        reason: 'User asked for a browser screenshot',
      },
    ],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'browser'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.grantedCategoryIds, [])
  assert.deepEqual(plan.deniedRequests, [
    {
      operation: 'browser',
      categoryId: 'browser',
      code: 'not_implemented',
      message: '当前运行态没有注册 browser 分类工具。',
    },
  ])
})

test('allocator routes long-tail office and memory work to sub-agent presets', async () => {
  const allocator = new SessionToolAllocator()

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '生成文档并保存长期偏好',
    requests: [
      {
        intent: 'Need office and memory long-tail tools',
        operations: ['office', 'memory'],
        reason: 'User asked for document generation and durable memory management',
      },
    ],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'office', 'memory'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.grantedCategoryIds, [])
  assert.deepEqual(
    plan.deniedRequests.map((entry) => ({
      operation: entry.operation,
      categoryId: entry.categoryId,
      code: entry.code,
    })),
    [
      { operation: 'office', categoryId: 'office', code: 'sub_agent_only' },
      { operation: 'memory', categoryId: 'memory', code: 'sub_agent_only' },
    ]
  )
  assert.match(plan.message, /dispatch_agent/)
  assert.match(plan.message, /office/)
  assert.match(plan.message, /memory/)
})

test('allocator trips a fuse on the third repeated unresolved request', async () => {
  const allocator = new SessionToolAllocator({ unresolvedRequestFuseThreshold: 3 })
  const request = {
    intent: 'Need browser automation',
    operations: ['browser' as const],
    reason: 'User asked for a browser screenshot',
  }

  await allocator.plan({
    turn: 1,
    latestUserText: '控制浏览器截图',
    requests: [request],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'browser'],
    hasWorkspaceRoot: true,
  })
  await allocator.plan({
    turn: 2,
    latestUserText: '控制浏览器截图',
    requests: [request],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'browser'],
    hasWorkspaceRoot: true,
  })
  const third = await allocator.plan({
    turn: 3,
    latestUserText: '控制浏览器截图',
    requests: [request],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'browser'],
    hasWorkspaceRoot: true,
  })

  assert.equal(third.fuse.tripped, true)
  assert.match(third.fuse.message ?? '', /连续 3 次/)
  assert.deepEqual(third.grantedCategoryIds, [])
})

test('allocator keeps unmapped requests deterministic without external advice', async () => {
  const allocator = new SessionToolAllocator()

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '查一下最新资料',
    requests: [
      {
        intent: 'Need current external information',
        operations: [],
        reason: 'Deterministic allocator has no explicit operation mapping',
      },
    ],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  } as any)

  assert.deepEqual(plan.advisor, { called: false })
  assert.deepEqual(plan.grantedCategoryIds, [])
  assert.deepEqual(plan.deniedRequests, [])
  assert.deepEqual(plan.grantedToolNames, plan.baselineToolNames)
})

test('allocator keeps tool_read in baseline (hidden tool-space layer retired)', async () => {
  const allocator = new SessionToolAllocator({
    baselineToolNames: ['tool_map', 'tool_read', 'tool_replace'],
  })

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '需要内部工具',
    requests: [
      {
        intent: 'Need internal tool help',
        operations: [],
        reason: 'Deterministic allocator has no explicit operation mapping',
      },
    ],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  })

  // tool_read 现在与 tool_map/tool_replace 同为常驻内核工具，不再被「隐藏 tool-space 层」过滤掉。
  assert.deepEqual(plan.baselineToolNames, ['tool_map', 'tool_read', 'tool_replace'])
  assert.ok(plan.grantedToolNames.includes('tool_read'))
})

test('allocator passes tool_read through custom baselines', async () => {
  const allocator = new SessionToolAllocator({
    baselineToolNames: ['tool_map', 'tool_read', 'tool_replace'],
  })

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '你好',
    requests: [],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.baselineToolNames, ['tool_map', 'tool_read', 'tool_replace'])
  assert.deepEqual(plan.grantedToolNames, ['tool_map', 'tool_read', 'tool_replace'])
})

test('allocator skips catalog-only construction for deterministic grants', async () => {
  const allocator = new SessionToolAllocator()
  const catalogOnlyCategories = [
    {
      category: { id: 'browser' as ToolCategoryId },
      get tools(): ToolDescriptor[] {
        throw new Error('catalog-only tools should not be read by deterministic grants')
      },
    },
  ]

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '读取工作区文件',
    requests: [
      {
        intent: 'Need workspace inspection',
        operations: ['read'],
        reason: 'User asked to inspect code',
      },
    ],
    runtimeToolCategories,
    catalogToolCategories: catalogOnlyCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.grantedCategoryIds, ['workspace-inspect'])
  assert.ok(plan.grantedToolNames.includes('ws_read'))
  assert.deepEqual(plan.advisor, { called: false })
})

test('allocator derives runtime indexes without repeated array helpers', async () => {
  const allocator = new SessionToolAllocator()
  const countedRuntimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_map', 'general'),
        descriptor('tool_replace', 'general'),
        descriptor('tool_read', 'general'),
      ],
    },
    {
      category: { id: 'workspace-inspect' as ToolCategoryId },
      tools: [descriptor('ws_read', 'workspace-inspect')],
    },
    {
      category: { id: 'workspace-edit' as ToolCategoryId },
      tools: [descriptor('ws_apply_edit', 'workspace-edit')],
    },
  ]
  const runtimeCategoryHelperCalls = countArrayHelperCalls(countedRuntimeToolCategories, [
    'map',
    'filter',
    'flatMap',
  ])
  const runtimeToolHelperCalls: Array<Record<CountedArrayMethod, number>> = []
  for (const entry of countedRuntimeToolCategories) {
    runtimeToolHelperCalls.push(countArrayHelperCalls(entry.tools, ['map', 'filter']))
  }

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '读取并修改工作区文件',
    requests: [
      {
        intent: 'Need to inspect and edit workspace files',
        operations: ['read', 'edit'],
        reason: 'User asked for a code change',
      },
    ],
    runtimeToolCategories: countedRuntimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.grantedCategoryIds, ['workspace-inspect', 'workspace-edit'])
  assert.ok(plan.grantedToolNames.includes('ws_read'))
  assert.ok(plan.grantedToolNames.includes('ws_apply_edit'))
  assert.deepEqual(runtimeCategoryHelperCalls, {
    map: 0,
    filter: 0,
    flatMap: 0,
  })
  assert.equal(
    runtimeToolHelperCalls.reduce(
      (sum, counters) => sum + counters.map + counters.filter,
      0
    ),
    0
  )
})

test('allocator ignores catalog-only tools when deterministic runtime grants are unavailable', async () => {
  const allocator = new SessionToolAllocator()

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '控制浏览器截图',
    requests: [
      {
        intent: 'Need browser screenshot',
        operations: ['browser'],
        reason: 'Runtime category is not implemented',
      },
    ],
    runtimeToolCategories,
    catalogToolCategories: [
      ...runtimeToolCategories,
      {
        category: { id: 'browser' as ToolCategoryId },
        tools: [descriptor('browser_screenshot', 'browser')],
      },
    ],
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'browser'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.grantedCategoryIds, [])
  assert.deepEqual(plan.deniedRequests, [
    {
      operation: 'browser',
      categoryId: 'browser',
      code: 'not_implemented',
      message: '当前运行态没有注册 browser 分类工具。',
    },
  ])
  assert.deepEqual(plan.advisor, { called: false })
})

test('allocator does not infer exact catalog-only tools from unmapped requests', async () => {
  const allocator = new SessionToolAllocator()

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '读取网页内容',
    requests: [
      {
        intent: 'Need exact web fetch tool',
        operations: [],
        reason: 'Deterministic allocator has no exact-tool mapping',
      },
    ],
    runtimeToolCategories,
    catalogToolCategories: [
      ...runtimeToolCategories,
      {
        category: { id: 'web' as ToolCategoryId },
        tools: [descriptor('web_fetch', 'web')],
      },
    ],
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.grantedCategoryIds, [])
  assert.ok(!plan.grantedToolNames.includes('web_fetch'))
  assert.deepEqual(plan.deniedRequests, [])
  assert.deepEqual(plan.advisor, { called: false })
})
