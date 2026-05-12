import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import '../../../shared/extensions'
import type { ModelMessage } from 'ai'
import { ChatRuntimeEvents, type AgentEvent, type StreamTurnContextPayload } from '../../../shared/types'
import { ExecutionEventBus } from '../../../main/events/ExecutionEventBus'
import { ExecutionService } from '../../../main/domain/execution/ExecutionService'
import { WorkspaceRootService } from '../../../main/domain/workspace/WorkspaceRootService'
import type { AgentRunner } from '../../../main/agent/AgentRunner'
import { storagePathService } from '../../../main/storage/core/PathService'

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      caught: () => undefined,
    }),
  })
}

function createTurnContext(): StreamTurnContextPayload {
  return {
    kind: 'turn-context',
    turn: 1,
    roleId: 'coder',
    roleLabel: 'Coder',
    roleDescription: 'Codes',
    workflowType: 'coding-task',
    roleExpectedOutput: 'implementation',
    roleSkillMarkdown: '',
    roleRouteNote: '',
    roleRuntimeModel: {
      provider: 'openai',
      model: 'gpt-test',
      contextWindow: 128000,
      resolutionSource: 'chat-config',
      resolutionTrace: [{ provider: 'openai', model: 'gpt-test', status: 'selected' }],
    },
    systemPrompt: 'system',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    messages: [],
    allowedTools: ['velaros_workspace_read'],
    enabledToolCategories: ['workspace-inspect'],
  }
}

test('ExecutionService mirrors structured agent events into the execution ledger', async () => {
  setTestLogger()
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-service-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetExecutionRecordsPath =
    storagePathService.getExecutionRecordsPath.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getExecutionRecordsPath = () => join(rootDir, 'execution-records.json')

    const service = new ExecutionService({} as AgentRunner, new WorkspaceRootService())
    const forwardedEvents: AgentEvent[] = []

    const execution = await service.runManagedExecution({
      sourceSessionId: 'session-ledger',
      messages: [{ role: 'user', content: '检查执行事件账本' }] as ModelMessage[],
      events: new ExecutionEventBus({
        agent: (event) => forwardedEvents.push(event),
      }),
      run: async ({ events }) => {
        events.emitTurnContext(createTurnContext())
        events.emitToolStart({
          toolCallId: 'tool-1',
          toolName: 'velaros_workspace_read',
          args: { path: 'src/main/index.ts' },
        })
        events.emitToolDone({
          toolCallId: 'tool-1',
          result: { ok: true, content: 'x'.repeat(2000) },
        })
        events.emitAssistantRaw({
          kind: 'assistant-raw',
          turn: 1,
          content: [{ type: 'text', text: 'done' }],
        })
        events.emitRuntime(ChatRuntimeEvents.done())
      },
    })

    assert.equal(execution.status, 'completed')
    assert.deepEqual(
      forwardedEvents.map((event) => event.type),
      ['turn-context', 'tool-start', 'tool-done', 'assistant-raw', 'runtime']
    )
    assert.equal(
      execution.events.some((event) => event.kind === 'turn-context-captured'),
      true
    )
    assert.equal(
      execution.events.some((event) => event.kind === 'tool-call-started'),
      true
    )
    assert.equal(
      execution.events.some((event) => event.kind === 'tool-call-completed'),
      true
    )
    assert.equal(
      execution.events.some((event) => event.kind === 'assistant-output-captured'),
      true
    )
    assert.equal(
      execution.events.some(
        (event) =>
          event.kind === 'runtime-state-captured'
          && (event.payload as { kind?: string }).kind === 'done'
      ),
      true
    )
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getExecutionRecordsPath = originalGetExecutionRecordsPath
    await rm(rootDir, { recursive: true, force: true })
  }
})
