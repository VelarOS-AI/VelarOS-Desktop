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
      descriptor('tool_request', 'general'),
      descriptor('tool_list_names', 'general'),
      descriptor('tool_read', 'general'),
      descriptor('tool_reflect', 'general'),
      descriptor('workspace_roots', 'general'),
      descriptor('show_user_action_cards', 'general'),
      descriptor('switch_run_profile', 'general'),
      descriptor('run_command', 'general'),
    ],
  },
  {
    category: { id: 'workspace-inspect' as ToolCategoryId },
    tools: [descriptor('velaros_workspace_read', 'workspace-inspect')],
  },
  {
    category: { id: 'workspace-edit' as ToolCategoryId },
    tools: [descriptor('velaros_workspace_apply_edit', 'workspace-edit')],
  },
  {
    category: { id: 'web' as ToolCategoryId },
    tools: [descriptor('web_search', 'web')],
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
    'tool_request',
    'tool_list_names',
    'workspace_roots',
    'show_user_action_cards',
    'switch_run_profile',
    'run_command',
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
  assert.ok(plan.grantedToolNames.includes('velaros_workspace_read'))
  assert.ok(plan.grantedToolNames.includes('velaros_workspace_apply_edit'))
  assert.deepEqual(plan.deniedRequests, [])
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

test('allocator calls advisor with lightweight tool usage catalog only', async () => {
  const advisorInputs: unknown[] = []
  const allocator = new SessionToolAllocator({
    advisor: async (input) => {
      advisorInputs.push(input)
      const webSearch = input.catalog.tools.find((tool) => tool.name === 'web_search')
      assert.equal(webSearch?.usage, 'web_search description')
      assert.equal(Object.prototype.hasOwnProperty.call(webSearch ?? {}, 'inputSchema'), false)
      assert.equal(Object.prototype.hasOwnProperty.call(webSearch ?? {}, 'permissions'), false)
      assert.ok(!input.catalog.tools.some((tool) => tool.name === 'tool_read'))
      assert.ok(!input.catalog.tools.some((tool) => tool.name === 'tool_reflect'))
      assert.ok(
        !input.catalog.categories.some((category) =>
          category.toolNames.some((toolName) => toolName === 'tool_read' || toolName === 'tool_reflect')
        )
      )
      return {
        grantedCategoryIds: ['web'],
        grantedToolNames: ['web_search'],
        message: 'advisor granted web_search',
      }
    },
  })

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '查一下最新资料',
    requests: [],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
    toolInputSchemasByName: {
      web_search: {
        type: 'object',
        properties: { query: { type: 'string' } },
      },
    } as any,
  } as any)

  assert.equal(advisorInputs.length, 1)
  assert.deepEqual(plan.advisor, {
    called: true,
    message: 'advisor granted web_search',
  })
  assert.deepEqual(plan.grantedCategoryIds, ['web'])
  assert.ok(plan.grantedToolNames.includes('web_search'))
})

test('allocator hides reflection and single-tool detail readers from grants', async () => {
  const allocator = new SessionToolAllocator({
    advisor: (input) => {
      assert.ok(!input.catalog.tools.some((tool) => tool.name === 'tool_read'))
      assert.ok(!input.catalog.tools.some((tool) => tool.name === 'tool_reflect'))
      return {
        grantedCategoryIds: ['general'],
        grantedToolNames: ['tool_read', 'tool_reflect'],
        message: 'advisor requested hidden tools',
      }
    },
  })

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '需要内部工具',
    requests: [],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.ok(!plan.grantedToolNames.includes('tool_read'))
  assert.ok(!plan.grantedToolNames.includes('tool_reflect'))
})

test('allocator filters hidden tool-space methods out of custom baselines', async () => {
  const allocator = new SessionToolAllocator({
    baselineToolNames: ['tool_request', 'tool_read', 'tool_reflect'],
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

  assert.deepEqual(plan.baselineToolNames, ['tool_request'])
  assert.deepEqual(plan.grantedToolNames, ['tool_request'])
})

test('allocator skips advisor catalog construction when no advisor is configured', async () => {
  const allocator = new SessionToolAllocator()
  const catalogOnlyCategories = [
    {
      category: { id: 'browser' as ToolCategoryId },
      get tools(): ToolDescriptor[] {
        throw new Error('catalog-only tools should not be read without an advisor')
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
  assert.ok(plan.grantedToolNames.includes('velaros_workspace_read'))
  assert.deepEqual(plan.advisor, { called: false })
})

test('allocator derives runtime indexes without repeated array helpers', async () => {
  const allocator = new SessionToolAllocator()
  const countedRuntimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_list_names', 'general'),
        descriptor('tool_read', 'general'),
      ],
    },
    {
      category: { id: 'workspace-inspect' as ToolCategoryId },
      tools: [descriptor('velaros_workspace_read', 'workspace-inspect')],
    },
    {
      category: { id: 'workspace-edit' as ToolCategoryId },
      tools: [descriptor('velaros_workspace_apply_edit', 'workspace-edit')],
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
  assert.ok(plan.grantedToolNames.includes('velaros_workspace_read'))
  assert.ok(plan.grantedToolNames.includes('velaros_workspace_apply_edit'))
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

test('allocator builds advisor catalog indexes without repeated array helpers', async () => {
  const countedCatalogCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_read', 'general'),
        descriptor('tool_reflect', 'general'),
      ],
    },
    {
      category: { id: 'web' as ToolCategoryId },
      tools: [descriptor('web_search', 'web')],
    },
  ]
  const catalogCategoryHelperCalls = countArrayHelperCalls(countedCatalogCategories, [
    'map',
    'filter',
    'flatMap',
  ])
  const catalogToolHelperCalls: Array<Record<CountedArrayMethod, number>> = []
  for (const entry of countedCatalogCategories) {
    catalogToolHelperCalls.push(countArrayHelperCalls(entry.tools, ['map', 'filter']))
  }
  const allocator = new SessionToolAllocator({
    advisor: (input) => {
      assert.deepEqual(
        input.catalog.categories.map((category) => category.id),
        ['general', 'web']
      )
      assert.deepEqual(
        input.catalog.categories[0].toolNames,
        ['tool_request']
      )
      assert.deepEqual(
        input.catalog.tools.map((tool) => tool.name),
        ['tool_request', 'web_search']
      )
      return {
        grantedCategoryIds: ['web'],
        grantedToolNames: ['web_search'],
        message: 'advisor granted web',
      }
    },
  })

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '查一下资料',
    requests: [],
    runtimeToolCategories: countedCatalogCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.grantedCategoryIds, ['web'])
  assert.ok(plan.grantedToolNames.includes('web_search'))
  assert.deepEqual(catalogCategoryHelperCalls, {
    map: 0,
    filter: 0,
    flatMap: 0,
  })
  assert.equal(
    catalogToolHelperCalls.reduce(
      (sum, counters) => sum + counters.map + counters.filter,
      0
    ),
    0
  )
})

test('allocator records advisor fallback message for structured non-Error throws', async () => {
  const allocator = new SessionToolAllocator({
    advisor: () => {
      throw { message: 'advisor structured failure' }
    },
  })

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '继续',
    requests: [],
    runtimeToolCategories,
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'workspace-inspect', 'workspace-edit', 'web'],
    hasWorkspaceRoot: true,
  })

  assert.deepEqual(plan.advisor, {
    called: true,
    message: '工具分配器 advisor 调用失败，已退回确定性策略。',
    error: 'advisor structured failure',
  })
  assert.deepEqual(plan.grantedToolNames, plan.baselineToolNames)
})

test('allocator lets advisor inspect catalog-only tools without granting unavailable runtime tools', async () => {
  const allocator = new SessionToolAllocator({
    advisor: (input) => {
      assert.ok(input.catalog.tools.some((tool) => tool.name === 'browser_screenshot'))
      return {
        grantedCategoryIds: ['browser'],
        grantedToolNames: ['browser_screenshot'],
        message: 'advisor requested browser',
      }
    },
  })

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '控制浏览器截图',
    requests: [],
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
})

test('allocator does not grant catalog-only exact tools from an otherwise runtime category', async () => {
  const allocator = new SessionToolAllocator({
    advisor: (input) => {
      assert.ok(input.catalog.tools.some((tool) => tool.name === 'web_fetch'))
      return {
        grantedCategoryIds: [],
        grantedToolNames: ['web_fetch'],
        message: 'advisor requested catalog-only web tool',
      }
    },
  })

  const plan = await allocator.plan({
    turn: 1,
    latestUserText: '读取网页内容',
    requests: [],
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
  assert.deepEqual(plan.deniedRequests, [
    {
      operation: 'web',
      categoryId: 'web',
      code: 'not_implemented',
      message: '当前运行态没有注册 web_fetch 工具。',
    },
  ])
})
