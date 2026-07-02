/**
 * @test-meta
 * title: 工具注册表
 * summary: 工具注册：验证工具注册表的核心行为与回归场景。
 * area: tools
 */
import assert from 'node:assert/strict'

import { afterAll, test } from 'bun:test'
import { z } from 'zod'

import { ResidentControlToolNames } from '@velaros/core/constants/residentTools'
import { AppError } from '@velaros/core/error'
import type { ToolSurfaceProfileId } from '@velaros/core/types'

import { BuiltinProvider } from '../../main/tools/BuiltinProvider'
import type { ToolProvider, ToolRegistration } from '../../main/tools/Provider'
import { ToolBootstrap } from '../../main/tools/ToolBootstrap'
import { structureToolDescriptionForModel as toolDescription } from '../../main/tools/ToolDescription'
import { ToolRegistry } from '../../main/tools/ToolRegistry'
import { defineVelaTool, type ToolContext, type VelaTool } from '../../main/tools/ToolTypes'

const debugLogEntries: Array<{ message: string; args: unknown[] }> = []

// 捕获 debug 日志断言用；stub 必须覆盖完整 logger 面并在文件结束恢复原全局，
// 否则同进程后续测试拿到残缺 Log（曾导致 error 调用点在别的测试里抛 TypeError）。
const originalGlobalLog = Reflect.get(globalThis, 'Log')

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: (message: string, ...args: unknown[]) => {
      debugLogEntries.push({ message, args })
    },
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

afterAll(() => {
  Reflect.set(globalThis, 'Log', originalGlobalLog)
})

function resetDebugLogs(): void {
  debugLogEntries.length = 0
}

const visibleTool: VelaTool<Record<string, never>> = {
  description: createToolDescription('visible tool'),
  schema: z.object({}),
  permissions: [],
  execute: async () => null,
}

function createToolDescription(description: string): string {
  return toolDescription({
    categoryId: 'general',
    description,
    suitable: ['用于测试工具注册行为。'],
    forbidden: ['不要用于真实执行。'],
    usage: ['在单元测试中直接调用。'],
    examples: ['test_tool({})'],
    notes: ['测试专用。'],
  })
}

function assertNoTopLevelCompositionSchema(jsonSchema: Record<string, unknown>): void {
  assert.equal('anyOf' in jsonSchema, false)
  assert.equal('oneOf' in jsonSchema, false)
  assert.equal('allOf' in jsonSchema, false)
}

function createToolContext(
  profile: ToolSurfaceProfileId = 'guided',
  budgetOverrideToolNames: string[] = []
): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    log: Log.tag('ToolRegistryTest'),
    grantedPermissions: new Set(),
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => true,
    getEnabledToolCategories: () => ['general'],
    listToolCategories: () => [],
    system: {
      listWorkspaceRoots: () => [
        {
          path: '/tmp/workspace',
          active: true,
          exists: true,
          removable: true,
          source: 'project',
        },
      ],
    } as any,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
    codingSession: {
      hasToolCategoryAccess: () => true,
      isToolCategoryAllowed: () => true,
      hasActiveToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
      getToolSurfaceProfile: () => profile,
      getBudgetOverrideToolNames: () => budgetOverrideToolNames,
      recordToolResult: () => undefined,
      enableToolCategories: () => ['general'],
      disableToolCategories: () => ['general'],
      getEnabledToolCategories: () => ['general'],
      recordVerificationPlanResult: () => undefined,
      recordVerificationFailure: () => undefined,
      getSnapshot: () => ({
        modifiedPaths: [],
        hasWorkspaceEdits: false,
        hasWorkspaceInspection: false,
        needsChangeInspection: false,
        needsVerificationCommand: false,
        reminderIssuedForCurrentEdits: false,
        latestVerificationStatus: null,
      }),
    },
    role: {
      id: 'coder',
      label: 'coder',
      description: 'coder',
      nextAllowedRoles: [],
    },
  } as any
}

function createProvider(
  id: string,
  tools: Array<Pick<ToolRegistration, 'name' | 'categoryId' | 'override'>>,
  options: { override?: boolean } = {}
): ToolProvider {
  return {
    id,
    kind: 'project-local',
    label: `Provider ${id}`,
    override: options.override,
    listTools: () =>
      tools.map((entry) => ({
        ...entry,
        tool: visibleTool,
      })),
  }
}

test('ToolRegistry delegates visible descriptor listing through capability registry', () => {
  const registry = new ToolRegistry()
  registry.register('visible_tool', visibleTool, 'general')

  const descriptors = registry.listAvailable(createToolContext())

  assert.deepEqual(
    descriptors.map((descriptor) => descriptor.name),
    ['visible_tool']
  )
  assert.equal(descriptors[0]?.systemEnabled, true)
  assert.equal(descriptors[0]?.registrationStatus, 'active')
})

test('ToolRegistry registers tools through providers and exposes provider metadata', () => {
  const registry = new ToolRegistry()
  registry.registerProvider(
    createProvider('project-local:test', [
      { name: 'project_search', categoryId: 'workspace-inspect' },
      { name: 'project_note', categoryId: 'general' },
    ])
  )

  assert.deepEqual(registry.names.sort(), ['project_note', 'project_search'])
  assert.deepEqual(registry.providerDescriptors, [
    {
      id: 'project-local:test',
      kind: 'project-local',
      label: 'Provider project-local:test',
      enabled: true,
      toolCount: 2,
    },
  ])
  assert.equal(registry.getDescriptor('project_search')?.providerId, 'project-local:test')
  assert.equal(registry.getDescriptor('project_search')?.providerKind, 'project-local')
  assert.equal(
    registry
      .getOverviewWithDisabledTools([])
      .flatMap((entry) => entry.tools)
      .find((tool) => tool.name === 'project_note')?.providerId,
    'project-local:test'
  )
})

test('ToolRegistry rejects implicit duplicate direct tool registration', () => {
  const registry = new ToolRegistry()

  registry.register('shared_tool', visibleTool, 'general')

  assert.throws(
    () => registry.register('shared_tool', visibleTool, 'workspace-inspect'),
    (error) => {
      const appError = AppError.from(error)
      assert.equal(appError.code, 'VALIDATION')
      assert.match(appError.message, /override=true/)
      return true
    }
  )
  assert.equal(registry.getDescriptor('shared_tool')?.categoryId, 'general')
})

test('ToolRegistry rejects runtime specs registered under a different tool name', () => {
  const registry = new ToolRegistry()
  const namedTool = defineVelaTool({
    name: 'contract_tool',
    role: 'inspect',
    category: 'general',
    summary: 'Contract named tool.',
    suitable: ['用于测试工具名契约。'],
    forbidden: ['不要用于真实执行。'],
    usage: ['在单元测试中直接调用。'],
    examples: [{}],
    notes: ['测试专用。'],
    schema: z.object({}),
    permissions: [],
    execute: async () => null,
  })

  assert.throws(
    () => registry.register('different_tool_name', namedTool, 'general'),
    (error) => {
      const appError = AppError.from(error)
      assert.equal(appError.code, 'VALIDATION')
      assert.match(appError.message, /contract_tool/)
      assert.match(appError.message, /different_tool_name/)
      return true
    }
  )
})

test('ToolRegistry requires explicit override for provider tool replacement', () => {
  const registry = new ToolRegistry()

  registry.registerProvider(
    createProvider('provider:a', [{ name: 'shared_tool', categoryId: 'general' }])
  )

  assert.throws(
    () =>
      registry.registerProvider(
        createProvider('provider:b', [{ name: 'shared_tool', categoryId: 'workspace-inspect' }])
      ),
    (error) => {
      const appError = AppError.from(error)
      assert.equal(appError.code, 'VALIDATION')
      assert.match(appError.message, /override=true/)
      return true
    }
  )

  registry.registerProvider(
    createProvider('provider:b', [
      { name: 'shared_tool', categoryId: 'workspace-inspect', override: true },
    ])
  )

  assert.equal(registry.getDescriptor('shared_tool')?.providerId, 'provider:b')
  assert.deepEqual(
    registry.providerDescriptors.map((provider) => [provider.id, provider.toolCount]),
    [
      ['provider:a', 0],
      ['provider:b', 1],
    ]
  )

  const sharedTools = registry
    .getOverviewWithDisabledTools([])
    .flatMap((entry) => entry.tools)
    .filter((tool) => tool.name === 'shared_tool')
  assert.equal(sharedTools.length, 2)
  assert.equal(
    sharedTools.find((tool) => tool.providerId === 'provider:a')?.registrationStatus,
    'overridden'
  )
  assert.equal(sharedTools.find((tool) => tool.providerId === 'provider:a')?.systemEnabled, false)
  assert.equal(
    sharedTools.find((tool) => tool.providerId === 'provider:a')?.overriddenByProviderId,
    'provider:b'
  )

  registry.unregisterProvider('provider:b')

  assert.equal(registry.getDescriptor('shared_tool')?.providerId, 'provider:a')
  assert.equal(registry.getDescriptor('shared_tool')?.categoryId, 'general')
  assert.deepEqual(
    registry
      .getOverviewWithDisabledTools([])
      .flatMap((entry) => entry.tools)
      .filter((tool) => tool.name === 'shared_tool')
      .map((tool) => [tool.providerId, tool.registrationStatus]),
    [['provider:a', 'active']]
  )
  assert.deepEqual(
    registry.providerDescriptors.map((provider) => [provider.id, provider.toolCount]),
    [['provider:a', 1]]
  )
})

test('ToolRegistry requires explicit provider id replacement', () => {
  const registry = new ToolRegistry()

  registry.registerProvider(
    createProvider('provider:a', [{ name: 'first_tool', categoryId: 'general' }])
  )

  assert.throws(
    () =>
      registry.registerProvider(
        createProvider('provider:a', [{ name: 'second_tool', categoryId: 'workspace-inspect' }])
      ),
    (error) => {
      const appError = AppError.from(error)
      assert.equal(appError.code, 'VALIDATION')
      assert.match(appError.message, /工具 provider 已被注册：provider:a/)
      return true
    }
  )

  registry.registerProvider(
    createProvider('provider:a', [{ name: 'second_tool', categoryId: 'workspace-inspect' }], {
      override: true,
    })
  )

  assert.equal(registry.getDescriptor('first_tool'), null)
  assert.equal(registry.getDescriptor('second_tool')?.providerId, 'provider:a')
  assert.deepEqual(registry.providerDescriptors, [
    {
      id: 'provider:a',
      kind: 'project-local',
      label: 'Provider provider:a',
      enabled: true,
      toolCount: 1,
    },
  ])
})

test('ToolRegistry exposes the active tool surface schema to the model', () => {
  const registry = new ToolRegistry()
  const surfaceTool: VelaTool<{ baseValue: string }> = {
    description: createToolDescription('base description'),
    schema: z.object({ baseValue: z.string() }),
    surfaces: {
      preset: {
        description: createToolDescription('preset description'),
        schema: z.object({ presetValue: z.string() }),
        normalize: (input) => ({ baseValue: input.presetValue }),
      },
      guided: {
        description: createToolDescription('guided description'),
        schema: z.object({ guidedValue: z.string() }),
        normalize: (input) => ({ baseValue: input.guidedValue }),
      },
    },
    permissions: [],
    execute: async () => null,
  }

  registry.register('surface_tool', surfaceTool, 'general')

  const presetTool = registry.toAiTools(createToolContext('preset')).surface_tool
  const guidedTool = registry.toAiTools(createToolContext('guided')).surface_tool
  const expertFallbackTool = registry.toAiTools(createToolContext('expert')).surface_tool

  assert.match(presetTool?.description ?? '', /^描述：preset description/)
  assert.match(guidedTool?.description ?? '', /^描述：guided description/)
  assert.match(expertFallbackTool?.description ?? '', /^描述：base description/)
  assert.ok(JSON.stringify(presetTool?.inputSchema).includes('presetValue'))
  assert.ok(JSON.stringify(guidedTool?.inputSchema).includes('guidedValue'))
  assert.ok(JSON.stringify(expertFallbackTool?.inputSchema).includes('baseValue'))
})

test('ToolRegistry reuses model input schema wrappers for the same tool surface', () => {
  const registry = new ToolRegistry()
  const surfaceTool: VelaTool<{ baseValue: string }> = {
    description: createToolDescription('base description'),
    schema: z.object({ baseValue: z.string() }),
    surfaces: {
      preset: {
        description: createToolDescription('preset description'),
        schema: z.object({ presetValue: z.string() }),
        normalize: (input) => ({ baseValue: input.presetValue }),
      },
    },
    permissions: [],
    execute: async () => null,
  }

  registry.register('surface_tool', surfaceTool, 'general')

  const firstTool = registry.toAiTools(createToolContext('preset')).surface_tool
  const secondTool = registry.toAiTools(createToolContext('preset')).surface_tool

  assert.ok(firstTool?.inputSchema)
  assert.strictEqual(firstTool?.inputSchema, secondTool?.inputSchema)
})

test('ToolRegistry invalidates cached input schema wrappers when a tool is overridden', () => {
  const registry = new ToolRegistry()
  const firstTool: VelaTool<{ value: string }> = {
    description: createToolDescription('first version'),
    schema: z.object({ value: z.string() }),
    permissions: [],
    execute: async () => null,
  }
  const secondTool: VelaTool<{ replacement: string }> = {
    description: createToolDescription('second version'),
    schema: z.object({ replacement: z.string() }),
    permissions: [],
    execute: async () => null,
  }

  registry.register('changing_tool', firstTool, 'general')
  const firstInputSchema = registry.toAiTools(createToolContext()).changing_tool?.inputSchema
  registry.register('changing_tool', secondTool, 'general', undefined, { override: true })
  const replacementInputSchema = registry.toAiTools(createToolContext()).changing_tool?.inputSchema

  assert.ok(firstInputSchema)
  assert.ok(replacementInputSchema)
  assert.notStrictEqual(firstInputSchema, replacementInputSchema)
  assert.ok(JSON.stringify(replacementInputSchema).includes('replacement'))
})

test('ToolRegistry preserves record schemas when exposing tools to the model', async () => {
  const registry = new ToolRegistry()
  const recordTool: VelaTool<{ baseRevisions: Record<string, string> }> = {
    description: createToolDescription('record tool'),
    schema: z.strictObject({
      baseRevisions: z.record(z.string(), z.string()),
    }),
    permissions: [],
    execute: async () => null,
  }

  registry.register('record_tool', recordTool, 'general')

  const exposedTool = registry.toAiTools(createToolContext()).record_tool
  const inputSchema = exposedTool?.inputSchema as any
  const baseRevisionsSchema = inputSchema.jsonSchema.properties.baseRevisions

  assert.deepEqual(baseRevisionsSchema.additionalProperties, { type: 'string' })
  assert.equal(
    (await inputSchema.validate({
      baseRevisions: { 'src/a.ts': 'rev-a' },
    })).success,
    true
  )
})

test('ToolRegistry exposes canonical provider input schemas without weakening validation', async () => {
  const registry = new ToolRegistry()
  const orderedTool: VelaTool<{ zeta: string; alpha: string }> = {
    description: createToolDescription('ordered schema tool'),
    schema: z.strictObject({
      zeta: z.string(),
      alpha: z.string(),
    }),
    permissions: [],
    execute: async () => null,
  }

  registry.register('ordered_tool', orderedTool, 'general')

  const inputSchema = registry.toAiTools(createToolContext()).ordered_tool?.inputSchema as any
  const jsonSchema = inputSchema.jsonSchema as Record<string, unknown>

  assert.deepEqual(jsonSchema.required, ['alpha', 'zeta'])
  assert.deepEqual(Object.keys(jsonSchema.properties as Record<string, unknown>), ['alpha', 'zeta'])
  assert.equal((await inputSchema.validate({ alpha: 'a', zeta: 'z' })).success, true)
  assert.equal((await inputSchema.validate({ alpha: 'a' })).success, false)
})

test('ToolRegistry exposes provider tools in deterministic name order when no allow list is supplied', () => {
  const registry = new ToolRegistry()
  const zetaTool: VelaTool<Record<string, never>> = {
    description: createToolDescription('zeta tool'),
    schema: z.strictObject({}),
    permissions: [],
    execute: async () => null,
  }
  const alphaTool: VelaTool<Record<string, never>> = {
    description: createToolDescription('alpha tool'),
    schema: z.strictObject({}),
    permissions: [],
    execute: async () => null,
  }

  registry.register('zeta_tool', zetaTool, 'general')
  registry.register('alpha_tool', alphaTool, 'general')

  assert.deepEqual(Object.keys(registry.toAiTools(createToolContext())), [
    'alpha_tool',
    'zeta_tool',
  ])
})

test('ToolRegistry does not throw during request serialization when a schema cannot be converted', () => {
  const registry = new ToolRegistry()
  const transformTool: VelaTool<{ value: string }> = {
    description: createToolDescription('transform tool'),
    schema: z.object({
      value: z.string().transform((value) => value.trim()),
    }),
    permissions: [],
    execute: async () => null,
  }

  registry.register('transform_tool', transformTool, 'general')

  assert.doesNotThrow(() => registry.estimateToolsSerializedChars(createToolContext()))
  const exposedTool = registry.toAiTools(createToolContext()).transform_tool

  assert.ok(exposedTool?.inputSchema)
  assert.doesNotThrow(() => JSON.stringify(exposedTool.inputSchema))
  assert.match(JSON.stringify(exposedTool.inputSchema), /unsupported/)
})

test('ToolRegistry passes through non-structured provider descriptions at runtime', () => {
  const registry = new ToolRegistry()
  const providerTool: VelaTool<Record<string, never>> = {
    description: 'Plain external tool description',
    schema: z.object({}),
    permissions: [],
    execute: async () => null,
  }

  registry.registerProvider({
    id: 'provider:plain-description',
    kind: 'plugin',
    label: 'Plain provider',
    listTools: () => [
      { name: 'plain_provider_tool', categoryId: 'general', tool: providerTool },
    ],
  })

  assert.equal(
    registry.getDescriptor('plain_provider_tool')?.description,
    'Plain external tool description'
  )
  assert.equal(
    registry.toAiTools(createToolContext()).plain_provider_tool?.description,
    'Plain external tool description'
  )
  assert.equal(
    registry.listAvailable(createToolContext())[0]?.description,
    'Plain external tool description'
  )
})

test('ToolRegistry exposes provider-compatible read schemas while runtime validation keeps bounds', async () => {
  const registry = new ToolRegistry()
  const readLikeTool: VelaTool<{
    path: string | string[]
    range?: { startLine?: number; endLine?: number }
    maxBytes?: number
    maxChars?: number
    allowUnbounded?: boolean
  }> = {
    description: createToolDescription('read-like tool'),
    schema: z.strictObject({
      path: z.union([z.array(z.string()).min(1), z.string()]),
      range: z.strictObject({
        startLine: z.number().optional(),
        endLine: z.number().optional(),
      }).optional(),
      maxBytes: z.number().optional(),
      maxChars: z.number().optional(),
      allowUnbounded: z.boolean().optional(),
    }).superRefine((value, ctx) => {
      if (!value.range?.endLine && !value.maxBytes && !value.maxChars && !value.allowUnbounded) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['allowUnbounded'],
          message: 'bounded read required',
        })
      }
    }),
    permissions: [],
    execute: async () => null,
  }

  registry.register('read_like_tool', readLikeTool, 'general')

  const inputSchema = registry.toAiTools(createToolContext()).read_like_tool?.inputSchema as any
  const jsonSchema = inputSchema.jsonSchema as Record<string, unknown>

  assertNoTopLevelCompositionSchema(jsonSchema)
  assert.equal((await inputSchema.validate({ path: 'a.ts' })).success, false)
  assert.equal((await inputSchema.validate({ path: ['a.ts'], maxChars: 100 })).success, true)
})

test('ToolRegistry exposes provider-compatible top-level discriminated union schemas', async () => {
  const registry = new ToolRegistry()
  const unionTool: VelaTool<
    | { action: 'read'; path: string }
    | { action: 'write'; path: string; content: string }
  > = {
    description: createToolDescription('union tool'),
    schema: z.discriminatedUnion('action', [
      z.strictObject({
        action: z.literal('read'),
        path: z.string(),
      }),
      z.strictObject({
        action: z.literal('write'),
        path: z.string(),
        content: z.string(),
      }),
    ]),
    permissions: [],
    execute: async () => null,
  }

  registry.register('union_tool', unionTool, 'general')

  const inputSchema = registry.toAiTools(createToolContext()).union_tool?.inputSchema as any
  const jsonSchema = inputSchema.jsonSchema as Record<string, unknown>
  const properties = jsonSchema.properties as Record<string, unknown>

  assertNoTopLevelCompositionSchema(jsonSchema)
  assert.equal(jsonSchema.type, 'object')
  assert.ok(properties.action)
  assert.ok(properties.path)
  assert.ok(properties.content)
  assert.equal((await inputSchema.validate({ action: 'write', path: 'a.ts', content: 'x' })).success, true)
  assert.equal((await inputSchema.validate({ action: 'write', path: 'a.ts' })).success, false)
})

test('ToolRegistry structures descriptions without injecting category defaults', () => {
  const registry = new ToolRegistry()
  registry.register('project_search', visibleTool, 'workspace-inspect')

  const exposedTool = registry.toAiTools(createToolContext()).project_search

  assert.ok(exposedTool)
  const description = exposedTool.description
  if (typeof description !== 'string') {
    throw new Error('expected exposed tool description to be a string')
  }
  assert.match(description, /^描述：visible tool/)
  assert.match(description, /适合：\n- 用于测试工具注册行为。/)
  assert.match(description, /禁止：\n- 不要用于真实执行。/)
  assert.doesNotMatch(description, /强制流程：/)
  assert.match(description, /用法：\n- 在单元测试中直接调用。/)
  assert.match(description, /示例：\n- test_tool\(\{\}\)/)
})

test('ToolRegistry estimates serialized schema bytes per active tool surface', () => {
  const registry = new ToolRegistry()
  const surfaceTool: VelaTool<{ baseValue: string; details: string }> = {
    description: createToolDescription('base description with a longer schema'),
    schema: z.object({
      baseValue: z.string(),
      details: z.string(),
    }),
    surfaces: {
      preset: {
        description: createToolDescription('preset'),
        schema: z.object({ value: z.string() }),
        normalize: (input) => ({ baseValue: input.value, details: '' }),
      },
    },
    permissions: [],
    execute: async () => null,
  }

  registry.register('surface_tool', surfaceTool, 'general')

  const presetChars = registry.estimateToolsSerializedChars(createToolContext('preset'), [
    'surface_tool',
  ])
  const expertChars = registry.estimateToolsSerializedChars(createToolContext('expert'), [
    'surface_tool',
  ])
  const presetCharsAgain = registry.estimateToolsSerializedChars(createToolContext('preset'), [
    'surface_tool',
  ])

  assert.equal(presetChars, presetCharsAgain)
  assert.notEqual(presetChars, expertChars)
  assert.ok(presetChars < expertChars)
})

test('ToolRegistry estimates serialized schema bytes for an explicit profile', () => {
  const registry = new ToolRegistry()
  const surfaceTool: VelaTool<{ baseValue: string; details: string }> = {
    description: createToolDescription('base description with a longer schema'),
    schema: z.object({
      baseValue: z.string(),
      details: z.string(),
    }),
    surfaces: {
      preset: {
        description: createToolDescription('preset'),
        schema: z.object({ value: z.string() }),
        normalize: (input) => ({ baseValue: input.value, details: '' }),
      },
    },
    permissions: [],
    execute: async () => null,
  }

  registry.register('surface_tool', surfaceTool, 'general')

  const context = createToolContext('preset')
  const currentChars = registry.estimateToolsSerializedChars(context, ['surface_tool'])
  const directChars = registry.estimateToolsSerializedCharsForProfile(context, 'direct', [
    'surface_tool',
  ])

  assert.ok(currentChars < directChars)
})

test('ToolRegistry exposes compact model descriptions while tool details keep full text', () => {
  const registry = new ToolRegistry()
  const fullDescription = toolDescription({
    categoryId: 'general',
    description: 'compact description',
    suitable: ['first suitable', 'second suitable'],
    forbidden: ['first forbidden', 'second forbidden'],
    usage: ['first usage', 'second usage'],
    examples: ['compact_tool({})', 'compact_tool({"deep":true})'],
    notes: ['first note', 'second note'],
  })
  const compactTool: VelaTool<Record<string, never>> = {
    description: fullDescription,
    schema: z.object({}),
    permissions: [],
    execute: async () => null,
  }

  registry.register('compact_tool', compactTool, 'general')

  const exposedDescription = String(
    registry.toAiTools(createToolContext(), ['compact_tool']).compact_tool?.description
  )
  const detailDescription = registry.describeToolInputSchema(
    createToolContext(),
    'compact_tool'
  )?.description

  assert.match(exposedDescription, /first suitable/)
  assert.doesNotMatch(exposedDescription, /second suitable/)
  assert.match(exposedDescription, /first note/)
  assert.doesNotMatch(exposedDescription, /second note/)
  assert.match(detailDescription ?? '', /second suitable/)
  assert.match(detailDescription ?? '', /second note/)
})

test('ToolRegistry estimates serialized schema bytes by name without mapping visible entries', () => {
  const registry = new ToolRegistry()
  registry.register('visible_tool', visibleTool, 'general')
  const helper = (registry as unknown as {
    helper: {
      listAvailableEntries: (...args: unknown[]) => Array<[string, unknown]>
    }
  }).helper
  const originalListAvailableEntries = helper.listAvailableEntries
  let entriesMapCalls = 0
  helper.listAvailableEntries = function countedListAvailableEntries(...args: unknown[]) {
    const entries = originalListAvailableEntries.apply(this, args)
    Object.defineProperty(entries, 'map', {
      configurable: true,
      value: () => {
        entriesMapCalls += 1
        throw new Error('schema byte estimation should build the result without Array.map')
      },
    })
    return entries
  }

  try {
    const charsByName = registry.estimateToolSerializedCharsByName(createToolContext(), [
      'visible_tool',
    ])

    assert.equal((charsByName.visible_tool ?? 0) > 0, true)
  } finally {
    helper.listAvailableEntries = originalListAvailableEntries
  }

  assert.equal(entriesMapCalls, 0)
})

test('ToolRegistry estimates provider schema hashes by name from the active surface', () => {
  const registry = new ToolRegistry()
  registry.register(
    'hash_tool',
    {
      description: createToolDescription('hash tool'),
      schema: z.object({ value: z.string().describe('same width a') }),
      permissions: [],
      execute: async () => null,
    },
    'general'
  )
  const first = registry.estimateToolSchemaHashesByName(createToolContext(), ['hash_tool'])

  registry.register(
    'hash_tool',
    {
      description: createToolDescription('hash tool changed'),
      schema: z.object({ value: z.string().describe('same width b') }),
      permissions: [],
      execute: async () => null,
    },
    'general',
    undefined,
    { override: true }
  )
  const second = registry.estimateToolSchemaHashesByName(createToolContext(), ['hash_tool'])

  assert.equal(typeof first.hash_tool, 'string')
  assert.notEqual(first.hash_tool, second.hash_tool)
})

test('ToolRegistry demotes large direct schemas until exact tools are loaded', () => {
  const registry = new ToolRegistry()
  const largeShape = Object.fromEntries(
    Array.from({ length: 80 }, (_value, index) => [
      `field_${String(index).padStart(2, '0')}`,
      z.string().describe('Detailed direct-only field. '.repeat(12)),
    ])
  )
  const largeTool: VelaTool<Record<string, string>> = {
    description: createToolDescription('full direct description'),
    schema: z.object(largeShape),
    surfaces: {
      preset: {
        description: createToolDescription('preset manifest description'),
        schema: z.object({
          intent: z.enum(['inspect', 'load-schema']),
        }),
        normalize: () => ({}),
      },
    },
    permissions: [],
    execute: async () => null,
  }

  registry.register('large_manifest_tool', largeTool, 'general')

  let visibleSurfaceProfiles: Record<string, ToolSurfaceProfileId | 'base'> = {}
  const demotedContext = {
    ...createToolContext('direct'),
    setCurrentVisibleToolSurfaceProfiles: (
      profiles: Record<string, ToolSurfaceProfileId | 'base'>
    ) => {
      visibleSurfaceProfiles = profiles
    },
  } as ToolContext
  const demotedTool = registry.toAiTools(demotedContext).large_manifest_tool
  const loadedTool = registry.toAiTools(
    createToolContext('direct', ['large_manifest_tool'])
  ).large_manifest_tool
  const demotedChars = registry.estimateToolsSerializedChars(createToolContext('direct'), [
    'large_manifest_tool',
  ])
  const loadedChars = registry.estimateToolsSerializedChars(
    createToolContext('direct', ['large_manifest_tool']),
    ['large_manifest_tool']
  )
  const directChars = registry.estimateToolsSerializedCharsForProfile(
    createToolContext('direct'),
    'direct',
    ['large_manifest_tool']
  )

  assert.match(demotedTool?.description ?? '', /^描述：preset manifest description/)
  assert.equal(visibleSurfaceProfiles.large_manifest_tool, 'preset')
  assert.ok(JSON.stringify(demotedTool?.inputSchema).includes('intent'))
  assert.equal(JSON.stringify(demotedTool?.inputSchema).includes('field_00'), false)
  assert.match(loadedTool?.description ?? '', /^描述：full direct description/)
  assert.ok(JSON.stringify(loadedTool?.inputSchema).includes('field_00'))
  assert.ok(demotedChars < directChars)
  assert.equal(loadedChars, directChars)
})

function readAnthropicCacheControl(exposedTool: unknown): unknown {
  const providerOptions = (exposedTool as { providerOptions?: Record<string, unknown> } | undefined)
    ?.providerOptions
  const anthropic = providerOptions?.anthropic as { cacheControl?: unknown } | undefined
  return anthropic?.cacheControl
}

test('ToolRegistry marks an Anthropic prompt-cache breakpoint on the last tool when the tools block is large', () => {
  const registry = new ToolRegistry()
  const largeShape = Object.fromEntries(
    Array.from({ length: 80 }, (_value, index) => [
      `field_${String(index).padStart(2, '0')}`,
      z.string().describe('Detailed direct-only field for cache breakpoint sizing. '.repeat(12)),
    ])
  )
  const largeTool: VelaTool<Record<string, string>> = {
    description: createToolDescription('full direct description'),
    schema: z.object(largeShape),
    permissions: [],
    execute: async () => null,
  }
  registry.register('small_tool', visibleTool, 'general')
  registry.register('large_tool', largeTool, 'general')

  const tools = registry.toAiTools(createToolContext('direct'))
  // 工具按 provider-facing 稳定顺序序列化，断点只挂在最后一个工具上即可缓存整段工具前缀。
  const orderedToolNames = Object.keys(tools)
  const lastToolName = orderedToolNames.at(-1)
  const cacheControlEntries = Object.values(tools).filter(
    (entry) => readAnthropicCacheControl(entry) !== undefined
  )

  assert.equal(cacheControlEntries.length, 1)
  assert.equal(lastToolName, 'small_tool')
  assert.deepEqual(readAnthropicCacheControl(tools[lastToolName]), { type: 'ephemeral' })
  assert.equal(readAnthropicCacheControl(tools.large_tool), undefined)
})

test('ToolRegistry skips the prompt-cache breakpoint when the tools block is below the minimum cacheable size', () => {
  const registry = new ToolRegistry()
  registry.register('small_tool', visibleTool, 'general')

  const tools = registry.toAiTools(createToolContext())

  assert.equal(readAnthropicCacheControl(tools.small_tool), undefined)
})

test('ToolRegistry uses prepared schema chars for prompt-cache breakpoint sizing', () => {
  const registry = new ToolRegistry()
  registry.register('small_tool', visibleTool, 'general')

  const tools = registry.toAiTools(createToolContext(), ['small_tool'], {
    toolSchemaChars: {
      small_tool: 9000,
    },
  })

  assert.deepEqual(readAnthropicCacheControl(tools.small_tool), { type: 'ephemeral' })
})

test('ToolRegistry emits history-compatible schemas for registered unavailable historical tools', () => {
  const registry = new ToolRegistry()
  const bashTool: VelaTool<{ command: string }> = {
    description: createToolDescription('shell command'),
    schema: z.object({
      command: z.string(),
    }),
    permissions: [],
    execute: async () => null,
  }
  registry.register('bash', bashTool, 'system-control')

  let currentVisibleToolNames = ['bash']
  const context = {
    ...createToolContext(),
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => [...currentVisibleToolNames],
    setCurrentVisibleToolNames: (toolNames: string[]) => {
      currentVisibleToolNames = [...toolNames]
    },
    codingSession: {
      ...createToolContext().codingSession,
      hasActiveToolCategoryAccess: (categoryId: string) => categoryId !== 'system-control',
    },
  } as ToolContext

  assert.deepEqual(Object.keys(registry.toAiTools(context, ['bash'])), [])

  const tools = registry.toAiTools(context, ['bash'], {
    historyToolNames: ['bash'],
  } as any)

  assert.deepEqual(Object.keys(tools), ['bash'])
  assert.match(tools.bash.description ?? '', /history-compatible/i)
  assert.match(JSON.stringify(tools.bash.inputSchema), /command/)
  assert.deepEqual(currentVisibleToolNames, [])
})

test('ToolRegistry toAiTools isolates cross-workspace tools by active space', () => {
  const registry = new ToolRegistry()
  const leaf: VelaTool<Record<string, never>> = {
    description: createToolDescription('leaf tool'),
    schema: z.object({}),
    permissions: [],
    execute: async () => null,
  }
  registry.register('bash', leaf, 'system-control')
  registry.register('ws_read', leaf, 'workspace-inspect')
  registry.register('tool_map', leaf, 'general')

  const ctxFor = (hasRoot: boolean): ToolContext =>
    ({
      ...createToolContext(),
      hasWorkspaceRoot: () => hasRoot,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => [],
      setCurrentVisibleToolNames: () => undefined,
      codingSession: {
        ...createToolContext().codingSession,
        hasActiveToolCategoryAccess: () => true,
      },
    }) as ToolContext

  // 系统工作区（无 root）：系统类工具 + 共享(general)在；项目类工具被隔离。
  const systemKeys = Object.keys(registry.toAiTools(ctxFor(false)))
  assert.equal(systemKeys.includes('bash'), true)
  assert.equal(systemKeys.includes('tool_map'), true)
  assert.equal(systemKeys.includes('ws_read'), false)

  // 项目工作区（有 root）：项目类工具 + 共享在；系统类工具被隔离。
  const projectKeys = Object.keys(registry.toAiTools(ctxFor(true)))
  assert.equal(projectKeys.includes('ws_read'), true)
  assert.equal(projectKeys.includes('tool_map'), true)
  assert.equal(projectKeys.includes('bash'), false)
})

test('ToolRegistry serializes model tools in the prepared allow-list order', () => {
  const registry = new ToolRegistry()
  registry.register('resident_first', visibleTool, 'general')
  registry.register('dynamic_middle_registered', visibleTool, 'general')
  registry.register('resident_second', visibleTool, 'general')

  const tools = registry.toAiTools(createToolContext(), [
    'resident_first',
    'resident_second',
    'dynamic_middle_registered',
  ])

  assert.deepEqual(Object.keys(tools), [
    'resident_first',
    'resident_second',
    'dynamic_middle_registered',
  ])
})

test('ToolRegistry pins resident controls before dynamic tools for cache-stable prefixes', () => {
  const registry = new ToolRegistry()
  registry.register('dynamic_a', visibleTool, 'general')
  registry.register('tool_replace', visibleTool, 'general')
  registry.register('workspace_roots', visibleTool, 'general')
  registry.register('dynamic_b', visibleTool, 'general')
  registry.register('tool_map', visibleTool, 'general')

  const tools = registry.toAiTools(createToolContext(), [
    'dynamic_a',
    'tool_replace',
    'dynamic_b',
    'workspace_roots',
    'tool_map',
  ])

  const expectedResidentPrefix = ResidentControlToolNames.filter((toolName) =>
    ['tool_map', 'tool_replace', 'workspace_roots'].includes(toolName)
  )
  assert.deepEqual(Object.keys(tools), [
    ...expectedResidentPrefix,
    'dynamic_a',
    'dynamic_b',
  ])
})

test('ToolRegistry pins resident controls even without an explicit allow-list', () => {
  const registry = new ToolRegistry()
  registry.register('dynamic_a', visibleTool, 'general')
  registry.register('tool_replace', visibleTool, 'general')
  registry.register('workspace_roots', visibleTool, 'general')
  registry.register('dynamic_b', visibleTool, 'general')
  registry.register('tool_map', visibleTool, 'general')

  const tools = registry.toAiTools(createToolContext())

  const expectedResidentPrefix = ResidentControlToolNames.filter((toolName) =>
    ['tool_map', 'tool_replace', 'workspace_roots'].includes(toolName)
  )
  assert.deepEqual(Object.keys(tools), [
    ...expectedResidentPrefix,
    'dynamic_a',
    'dynamic_b',
  ])
})

test('ToolBootstrap registers configured providers only once', () => {
  const registry = new ToolRegistry()
  let calls = 0
  const provider: ToolProvider = {
    id: 'provider:bootstrap',
    kind: 'plugin',
    label: 'Bootstrap provider',
    listTools: () => {
      calls += 1
      return [{ name: 'boot_tool', categoryId: 'general', tool: visibleTool }]
    },
  }
  const bootstrap = new ToolBootstrap(registry, [provider])

  bootstrap.registerDefaults()
  bootstrap.registerDefaults()

  assert.equal(calls, 1)
  assert.deepEqual(registry.names, ['boot_tool'])
  assert.equal(registry.providerDescriptors[0]?.id, 'provider:bootstrap')
})

test('ToolBootstrap registers system and workspace command tools without name collision', () => {
  const registry = new ToolRegistry()
  const bootstrap = new ToolBootstrap(registry, [new BuiltinProvider()])

  bootstrap.registerDefaults()

  assert.ok(registry.names.includes('bash'))
  assert.ok(registry.names.includes('ws_run_command'))
  assert.ok(registry.names.includes('ws_read'))
  assert.ok(registry.names.includes('ws_prepare_edit'))
})

test('ToolBootstrap exposes provider-compatible schemas for enabled builtin tools', () => {
  const registry = new ToolRegistry()
  const bootstrap = new ToolBootstrap(registry, [new BuiltinProvider()])

  bootstrap.registerDefaults()

  const tools = registry.toAiTools(createToolContext(), registry.names)
  const incompatibleToolNames = Object.entries(tools)
    .filter(([, exposedTool]: any) => {
      const jsonSchema = exposedTool.inputSchema?.jsonSchema as Record<string, unknown> | undefined
      return !!jsonSchema && (
        'anyOf' in jsonSchema ||
        'oneOf' in jsonSchema ||
        'allOf' in jsonSchema
      )
    })
    .map(([name]) => name)

  assert.deepEqual(incompatibleToolNames, [])
})

test('ToolBootstrap logs registered tool summary once', () => {
  resetDebugLogs()
  const registry = new ToolRegistry()
  const provider: ToolProvider = {
    id: 'provider:bootstrap',
    kind: 'plugin',
    label: 'Bootstrap provider',
    listTools: () => [
      { name: 'boot_tool', categoryId: 'general', tool: visibleTool },
      { name: 'inspect_tool', categoryId: 'workspace-inspect', tool: visibleTool },
      { name: 'second_inspect_tool', categoryId: 'workspace-inspect', tool: visibleTool },
    ],
  }
  const bootstrap = new ToolBootstrap(registry, [provider])

  bootstrap.registerDefaults()
  bootstrap.registerDefaults()

  assert.deepEqual(
    debugLogEntries.map((entry) => entry.message),
    ['registered tools']
  )
  assert.deepEqual(debugLogEntries[0]?.args, [
    {
      total: 3,
      categories: [
        { categoryId: 'general', count: 1 },
        { categoryId: 'workspace-inspect', count: 2 },
      ],
    },
  ])
})
