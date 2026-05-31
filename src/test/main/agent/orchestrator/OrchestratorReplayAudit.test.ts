/**
 * @test-meta
 * title: 编排器回放审计
 * summary: 主进程 · 智能体编排：编排器回放审计的阶段驱动、回放与审计。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

function createToolRegistryStub(): {
  get: (...args: any[]) => any
  getDescriptor: (...args: any[]) => any
  listAvailable: (...args: any[]) => any[]
} {
  return {
    get: (_toolName: string) => undefined,
    getDescriptor: (_toolName: string) => null,
    listAvailable: (_ctx: unknown, _allowList?: string[]) => [],
  }
}

const passthroughSchema = {
  safeParse: (args: Record<string, unknown>) => ({
    success: true,
    data: args,
  }),
}

test('OrchestratorReplayAudit executes allowed replay reads without ToolExecutor history side effects', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { OrchestratorReplayAudit } =
    await import('../../../../main/agent/OrchestratorReplay')
  const { OrchestratorRuntimeState } =
    await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = false
  let recordedToolResults = 0

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read'],
      execute: async () => {
        executed = true
        return { content: 'snapshot' }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read'],
      categoryId: 'workspace-inspect',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-live',
  })
  const replayAudit = new OrchestratorReplayAudit(toolRegistry as any)
  const result = await replayAudit.executeTool({
    toolCallId: 'replay-1',
    toolName: 'velaros_workspace_read',
    args: { paths: ['src/a.ts'], maxChars: 1000 },
    toolContext: {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: {
        recordToolResult: () => {
          recordedToolResults += 1
        },
      },
      orchestrator,
    } as any,
  })

  assert.equal(result.ok, true)
  assert.equal(executed, true)
  assert.equal(recordedToolResults, 0)
  const traces = orchestrator.listToolTraces()
  assert.equal(traces.length, 1)
  assert.equal(traces[0]?.phase, 'Replay')
  assert.equal(traces[0]?.phaseRunId, 'phase-live')
  assert.equal(traces[0]?.allowed, true)
})

test('OrchestratorReplayAudit returns structured output for replay schema failures', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { OrchestratorReplayAudit } =
    await import('../../../../main/agent/OrchestratorReplay')
  const toolRegistry = createToolRegistryStub()

  toolRegistry.get = () =>
    ({
      schema: {
        safeParse: () => ({
          success: false,
          error: {
            issues: [{ path: ['operations'], message: 'Expected array, received string' }],
          },
        }),
      },
      permissions: ['fs:read', 'fs:write'],
      execute: async () => ({ transactionId: 'tx-1' }),
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const replayAudit = new OrchestratorReplayAudit(toolRegistry as any)
  const result = await replayAudit.executeTool({
    toolCallId: 'replay-1',
    toolName: 'velaros_workspace_prepare_edit',
    args: { operations: '[]' },
    toolContext: {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: {
        recordToolResult: () => undefined,
      },
    } as any,
  })

  assert.equal(result.ok, false)
  assert.match(result.error, /参数校验失败/)
  assert.deepEqual(result.output, {
    error: 'schema_validation_failed',
    reason:
      '回放工具参数校验失败：velaros_workspace_prepare_edit。结构错误：operations: Expected array, received string',
    toolName: 'velaros_workspace_prepare_edit',
    details: {
      schemaIssues: [{ path: 'operations', message: 'Expected array, received string' }],
    },
  })
})

test('OrchestratorReplayAudit rejects replay writes through the shared policy core', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { OrchestratorReplayAudit } =
    await import('../../../../main/agent/OrchestratorReplay')
  const { OrchestratorRuntimeState } =
    await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = false

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read', 'fs:write'],
      execute: async () => {
        executed = true
        return { transactionId: 'tx-1' }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read', 'fs:write'],
      categoryId: 'workspace-edit',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-live',
  })
  const replayAudit = new OrchestratorReplayAudit(toolRegistry as any)
  const result = await replayAudit.executeTool({
    toolCallId: 'replay-1',
    toolName: 'velaros_workspace_prepare_edit',
    args: { operations: [] },
    toolContext: {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: {
        recordToolResult: () => undefined,
      },
      orchestrator,
    } as any,
  })

  assert.equal(result.ok, false)
  assert.match(result.error, /Replay/)
  assert.equal(executed, false)
  const traces = orchestrator.listToolTraces()
  assert.equal(traces.length, 1)
  assert.equal(traces[0]?.phase, 'Replay')
  assert.equal(traces[0]?.allowed, false)
})

test('OrchestratorReplayAudit turns evidence operations into compact capsules', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { OrchestratorReplayAudit } =
    await import('../../../../main/agent/OrchestratorReplay')
  const { OrchestratorRuntimeState } =
    await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read'],
      execute: async () => ({
        snapshot: { path: 'src/a.ts', revision: 'rev-1' },
        range: { startLine: 10, endLine: 20 },
        content: 'export function targetThing() {\n  return "expected fact";\n}\n',
      }),
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read'],
      categoryId: 'workspace-inspect',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-live',
  })
  const replayAudit = new OrchestratorReplayAudit(toolRegistry as any)
  const result = await replayAudit.executeEvidenceOperations({
    operations: [
      {
        id: 'read-target',
        tool: 'velaros_workspace_read',
        args: { paths: ['src/a.ts'], range: { startLine: 10, endLine: 20 }, maxChars: 1000 },
        purpose: '确认 targetThing 的返回值',
        expectedFact: 'expected fact',
      },
    ],
    toolContext: {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: {
        recordToolResult: () => undefined,
      },
      orchestrator,
    } as any,
  })

  assert.equal(result.partial, false)
  assert.equal(result.failures.length, 0)
  assert.equal(result.capsules.length, 1)
  assert.equal(result.capsules[0]?.sourceOp, 'read-target')
  assert.equal(result.capsules[0]?.path, 'src/a.ts')
  assert.equal(result.capsules[0]?.revision, 'rev-1')
  assert.equal(result.capsules[0]?.expectedFactStatus, 'satisfied')
  assert.equal(result.capsules[0]?.range?.startLine, 10)
  assert.match(result.capsules[0]?.contentHash ?? '', /^fnv1a:/)
  assert.deepEqual(result.replayToolCallIds, ['replay:read-target:1'])
  assert.equal(orchestrator.listToolTraces().length, 1)
})

test('Evidence replay marks truncated capsules when expected facts fall outside the budget', async () => {
  const { buildEvidenceCapsules, EvidenceReplayRunner } = await import('@velaros/agent-runtime')
  const operation = {
    id: 'read-large',
    tool: 'velaros_workspace_read',
    args: { paths: ['src/a.ts'], maxChars: 10 },
    expectedFact: 'needle at the end',
  }
  const output = {
    snapshot: { path: 'src/a.ts', revision: 'rev-1' },
    content: `${'x'.repeat(100)} needle at the end`,
  }
  const [capsule] = buildEvidenceCapsules(
    operation,
    output,
    {
      maxCapsuleChars: 24,
      maxCapsules: 1,
    }
  )

  assert.equal(capsule?.path, 'src/a.ts')
  assert.equal(capsule?.expectedFactStatus, 'truncated')
  assert.equal(capsule?.truncatedReason, 'maxCapsuleChars:24')
  assert.ok(capsule?.snippet?.includes('[truncated]'))

  const runner = new EvidenceReplayRunner({
    executeTool: async () => ({ ok: true, output }),
  })
  const result = await runner.run({
    operations: [operation],
    maxCapsuleChars: 24,
  })
  assert.equal(result.partial, true)
})
