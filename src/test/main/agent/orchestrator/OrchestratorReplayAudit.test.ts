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
    }) as never
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read'],
      categoryId: 'workspace-inspect',
      systemEnabled: true,
    }) as never
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as never

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-live',
  })
  const replayAudit = new OrchestratorReplayAudit(toolRegistry as never)
  const result = await replayAudit.executeTool({
    toolCallId: 'replay-1',
    toolName: 'velaros_workspace_read',
    args: { path: 'src/a.ts', maxChars: 1000 },
    toolContext: {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: {
        recordToolResult: () => {
          recordedToolResults += 1
        },
      },
      orchestrator,
    } as never,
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
    }) as never
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read', 'fs:write'],
      categoryId: 'workspace-edit',
      systemEnabled: true,
    }) as never
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as never

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-live',
  })
  const replayAudit = new OrchestratorReplayAudit(toolRegistry as never)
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
    } as never,
  })

  assert.equal(result.ok, false)
  assert.match(result.error, /Replay/)
  assert.equal(executed, false)
  const traces = orchestrator.listToolTraces()
  assert.equal(traces.length, 1)
  assert.equal(traces[0]?.phase, 'Replay')
  assert.equal(traces[0]?.allowed, false)
})
