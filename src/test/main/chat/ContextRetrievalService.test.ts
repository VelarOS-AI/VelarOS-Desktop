/**
 * @test-meta
 * title: 上下文检索服务
 * summary: 主进程 · 聊天：验证上下文检索服务的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { ChatContextEvidenceRecord, ChatMessage } from '@velaros/core/types'

import { contextRetrievalReferences } from '../../../main/chat/contextRetrieval/References'
import { ChatContextRetrievalService } from '../../../main/chat/ContextRetrievalService'
import type {
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexSnapshot,
  ChatContextRetrievalIndexStore,
} from '../../../main/storage/chat/ContextRetrievalIndexStore'

function createEmptyRetrievalIndex(sessionId: string): ChatContextRetrievalIndexSnapshot {
  return {
    version: 1,
    sessionId,
    builtAt: Date.now(),
    sourceFingerprint: {
      stateMtimeMs: 1,
      payloadMtimeMs: 1,
      payloadFingerprint: 'empty',
    },
    messages: [],
    toolPayloads: [],
    evidence: [],
  }
}

test('ChatContextRetrievalService retrieves tool payloads and flags repeated handles', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          'tool-1': {
            serializedResult: '{"status":"ok","result":"large output"}',
            displayResult: { status: 'ok', result: 'large output' },
          },
        },
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any
  )

  const first = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    reason: 'Need prior result',
  })
  const second = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    reason: 'Repeated lookup',
  })

  assert.equal(first.found, true)
  assert.equal(first.repeated, false)
  assert.match(first.content ?? '', /large output/)
  assert.equal(second.repeated, true)
  assert.equal(second.retrievalCount, 2)
  assert.match(second.warning ?? '', /已检索过/)
})

test('ChatContextRetrievalService retrieves direct tool payload handles without loading all payloads', async () => {
  let requestedKey: Nullable<string> = null
  const service = new ChatContextRetrievalService(
    {
      loadToolPayload: async (_sessionId: string, key: string) => {
        requestedKey = key
        return {
          serializedResult: '{"status":"ok","result":"single payload"}',
          displayResult: { status: 'ok', result: 'single payload' },
          toolName: 'tool_find',
        }
      },
      loadSessionPayloads: async () => {
        throw new Error('tool payload retrieve should not load the full payload snapshot')
      },
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any
  )

  const result = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    reason: 'Need one tool result',
  })

  assert.equal(requestedKey, 'tool-1')
  assert.equal(result.found, true)
  assert.equal(result.metadata?.storageKey, 'tool-1')
  assert.match(result.content ?? '', /single payload/)
})

test('ChatContextRetrievalService retrieves content-addressed tool payload refs', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          'ctx-payload:session-1:hash-1': {
            serializedResult: '{"status":"ok","result":"shared payload"}',
            displayResult: { status: 'ok', result: 'shared payload' },
            toolCallId: 'tool-1',
            toolName: 'tool_find',
            payloadRef: 'ctx-payload:session-1:hash-1',
            hash: 'hash-1',
          },
        },
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any
  )

  const result = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'ctx-payload:session-1:hash-1',
    reason: 'Need shared payload',
  })

  assert.equal(result.found, true)
  assert.equal(result.kind, 'tool-result')
  assert.match(result.content ?? '', /shared payload/)
  assert.equal(result.metadata?.toolCallId, 'tool-1')
  assert.equal(result.metadata?.payloadRef, 'ctx-payload:session-1:hash-1')
})

test('ChatContextRetrievalService readToolPayload accepts payloadRef', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          'ctx-payload:session-1:hash-2': {
            serializedResult: '{"status":"ok","result":"direct payload ref"}',
            displayResult: { status: 'ok', result: 'direct payload ref' },
            toolCallId: 'tool-2',
            toolName: 'tool_read',
            payloadRef: 'ctx-payload:session-1:hash-2',
            hash: 'hash-2',
          },
        },
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any
  )

  const result = await service.readToolPayload({
    sessionId: 'session-1',
    payloadRef: 'ctx-payload:session-1:hash-2',
    reason: 'Need direct payload ref',
  })

  assert.equal(result.found, true)
  assert.match(result.content ?? '', /direct payload ref/)
  assert.equal(result.metadata?.payloadRef, 'ctx-payload:session-1:hash-2')
})

test('ChatContextRetrievalService readToolPayload can return a selected JSON path', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          'tool-1': {
            serializedResult:
              '{"status":"ok","deep":{"target":{"value":"needle"},"other":"do-not-return"}}',
            displayResult: {
              status: 'ok',
              deep: {
                target: { value: 'needle' },
                other: 'do-not-return',
              },
            },
            toolCallId: 'tool-1',
            toolName: 'tool_read',
          },
        },
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any
  )

  const result = await service.readToolPayload({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    jsonPath: '$.deep.target',
    reason: 'Need selected branch',
  })

  assert.equal(result.found, true)
  assert.match(result.content ?? '', /jsonPath: \$\.deep\.target/)
  assert.match(result.content ?? '', /needle/)
  assert.doesNotMatch(result.content ?? '', /do-not-return/)
  assert.equal(result.metadata?.jsonPath, '$.deep.target')
  assert.equal(result.metadata?.jsonPathFound, true)
})

test('ChatContextRetrievalService readToolPayload accepts JSON paths without leading root marker', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          'tool-1': {
            serializedResult: JSON.stringify({
              files: [
                {
                  snapshot: {
                    content: '{"scripts":{"dev":"node scripts/devFast.mjs"}}',
                    size: 54,
                  },
                },
              ],
              unrelated: 'do-not-return',
            }),
            displayResult: {},
            toolCallId: 'tool-1',
            toolName: 'ws_read',
          },
        },
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any
  )

  const result = await service.readToolPayload({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    jsonPath: 'files[0].snapshot.content',
    reason: 'Need selected file content',
  })

  assert.equal(result.found, true)
  assert.match(result.content ?? '', /jsonPath: files\[0\]\.snapshot\.content/)
  assert.match(result.content ?? '', /node scripts\/devFast\.mjs/)
  assert.doesNotMatch(result.content ?? '', /do-not-return/)
  assert.equal(result.metadata?.jsonPath, 'files[0].snapshot.content')
  assert.equal(result.metadata?.jsonPathFound, true)
})

test('ChatContextRetrievalService scopes repeated retrieval warnings by execution', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          'tool-1': {
            serializedResult: '{"status":"ok"}',
            displayResult: { status: 'ok' },
          },
        },
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any
  )

  const first = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    retrievalScopeId: 'execution-a',
    reason: 'Need prior result',
  })
  const secondSameExecution = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    retrievalScopeId: 'execution-a',
    reason: 'Repeated lookup',
  })
  const firstNextExecution = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    retrievalScopeId: 'execution-b',
    reason: 'Fresh execution lookup',
  })

  assert.equal(first.repeated, false)
  assert.equal(secondSameExecution.repeated, true)
  assert.equal(firstNextExecution.repeated, false)
  assert.equal(firstNextExecution.retrievalCount, 1)
})

test('ChatContextRetrievalService scopes repeated retrieval warnings by session lineage', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          'tool-1': {
            serializedResult: '{"status":"ok"}',
            displayResult: { status: 'ok' },
          },
        },
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any
  )

  const firstPastBranch = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    retrievalScopeId: 'execution-a',
    sessionLineage: {
      sessionId: 'session-1',
      activeBranchId: 'branch-old',
      activeCheckpointId: 'checkpoint-old',
      cutoffTimestamp: 100,
    },
    reason: 'Need prior result',
  })
  const firstCurrentBranch = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    retrievalScopeId: 'execution-a',
    sessionLineage: {
      sessionId: 'session-1',
      activeBranchId: 'branch-current',
      activeCheckpointId: null,
      cutoffTimestamp: 200,
    },
    reason: 'Same execution id after branch switch',
  })
  const secondPastBranch = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    retrievalScopeId: 'execution-a',
    sessionLineage: {
      sessionId: 'session-1',
      activeBranchId: 'branch-old',
      activeCheckpointId: 'checkpoint-old',
      cutoffTimestamp: 100,
    },
    reason: 'Repeated old branch lookup',
  })
  const firstDepthLimitedVisibleBranches = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    retrievalScopeId: 'execution-b',
    sessionLineage: {
      sessionId: 'session-1',
      activeBranchId: 'branch-old',
      activeCheckpointId: 'checkpoint-old',
      visibleBranchIds: ['[Depth limit reached]'],
      cutoffTimestamp: 100,
    },
    reason: 'Depth-limited visible branch metadata',
  })
  const secondWithoutVisibleBranches = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'tool:tool-1',
    retrievalScopeId: 'execution-b',
    sessionLineage: {
      sessionId: 'session-1',
      activeBranchId: 'branch-old',
      activeCheckpointId: 'checkpoint-old',
      cutoffTimestamp: 100,
    },
    reason: 'Equivalent lookup without placeholder metadata',
  })

  assert.equal(firstPastBranch.repeated, false)
  assert.equal(firstCurrentBranch.repeated, false)
  assert.equal(secondPastBranch.repeated, true)
  assert.equal(secondPastBranch.retrievalCount, 2)
  assert.equal(firstDepthLimitedVisibleBranches.repeated, false)
  assert.equal(secondWithoutVisibleBranches.repeated, true)
  assert.equal(secondWithoutVisibleBranches.retrievalCount, 2)
})

test('ChatContextRetrievalService bounds in-memory retrieval bookkeeping', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any,
    undefined,
    {
      maxRetrievalCountEntries: 3,
    }
  )

  for (let index = 0; index < 8; index += 1) {
    await service.retrieveContextPayload({
      sessionId: 'session-1',
      handleId: `unknown:${index}`,
      retrievalScopeId: `execution-${index}`,
      reason: 'exercise bounded retrieval count state',
    })
  }

  const retrievalCounts = (service as unknown as { retrievalCounts: { size: number } }).retrievalCounts
  assert.equal(retrievalCounts.size, 3)

  const repeated = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'unknown:7',
    retrievalScopeId: 'execution-7',
    reason: 'repeat newest bounded key',
  })
  assert.equal(repeated.repeated, true)
  assert.equal(repeated.retrievalCount, 2)
})

test('ChatContextRetrievalService expands internal command log references', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-context-log-'))
  const logPath = join(dir, 'vela-command-123456-abcdef.log')
  await writeFile(logPath, 'head output\nimportant failure line\nfinal output\n', 'utf-8')

  try {
    const service = new ChatContextRetrievalService(
      {
        loadSessionPayloads: async () => ({
          sessionId: 'session-1',
          userMessages: {},
          assistantMessages: {},
          toolResults: {
            'tool-logs': {
              serializedResult: JSON.stringify({
                command: 'bun test',
                truncated: true,
                logPath,
              }),
              displayResult: { logPath },
            },
          },
        }),
      } as any,
      {
        loadSessionMessages: async () => [],
      } as any
    )

    const result = await service.retrieveContextPayload({
      sessionId: 'session-1',
      handleId: 'tool:tool-logs',
      reason: 'Need truncated command output',
    })

    assert.equal(result.found, true)
    assert.match(result.content ?? '', /referencedLogs/)
    assert.match(result.content ?? '', /important failure line/)
    assert.equal(Array.isArray(result.metadata?.referencedLogs), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ContextRetrievalReferences scans truncated JSON previews without parse debug noise', () => {
  const logPath = join(tmpdir(), 'vela-command-123456-abcdef.log')
  const serialized = JSON.stringify({
    ok: true,
    logPath,
    output: 'large output'.repeat(200),
  })
  const truncatedPreview = serialized.slice(0, serialized.indexOf(',"output"'))
  const debugCalls: unknown[][] = []
  const originalLog = globalThis.Log

  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: (...args: unknown[]) => debugCalls.push(args),
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })

  try {
    const references = contextRetrievalReferences.collectReferencedLogPaths(truncatedPreview, null)

    assert.deepEqual(references, [
      {
        path: logPath,
        source: 'serializedResult',
      },
    ])
    assert.equal(debugCalls.length, 0)
  } finally {
    Reflect.set(globalThis, 'Log', originalLog)
  }
})

test('ContextRetrievalReferences scans concatenated JSON previews without parse debug noise', () => {
  const logPath = join(tmpdir(), 'vela-command-234567-fedcba.log')
  const artifactPath = join(
    tmpdir(),
    'velaros-context-concat',
    '.velaros',
    'artifacts',
    'markdown',
    'report.md'
  )
  const concatenated = [
    JSON.stringify({ ok: true, logPath, artifactPath }),
    JSON.stringify({ ok: true, path: artifactPath }),
  ].join('\n')
  const debugCalls: unknown[][] = []
  const originalLog = globalThis.Log

  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: (...args: unknown[]) => debugCalls.push(args),
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })

  try {
    assert.deepEqual(contextRetrievalReferences.collectReferencedLogPaths(concatenated, null), [
      {
        path: logPath,
        source: 'serializedResult',
      },
    ])
    assert.deepEqual(
      contextRetrievalReferences.collectReferencedArtifactPaths(concatenated, null),
      [
        {
          path: artifactPath,
          source: 'serializedResult',
        },
      ]
    )
    assert.equal(debugCalls.length, 0)
  } finally {
    Reflect.set(globalThis, 'Log', originalLog)
  }
})

test('ContextRetrievalReferences ignores depth-limited placeholders without parse debug noise', () => {
  const debugCalls: unknown[][] = []
  const originalLog = globalThis.Log

  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: (...args: unknown[]) => debugCalls.push(args),
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })

  try {
    const artifactReferences = contextRetrievalReferences.collectReferencedArtifactPaths(
      '',
      {
        preview: '[Depth limit reached while serializing display result]',
      }
    )

    assert.deepEqual(artifactReferences, [])
    assert.equal(debugCalls.length, 0)
  } finally {
    Reflect.set(globalThis, 'Log', originalLog)
  }
})

test('ContextRetrievalReferences ignores depth-limited string placeholders on both reference paths', () => {
  const debugCalls: unknown[][] = []
  const originalLog = globalThis.Log

  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: (...args: unknown[]) => debugCalls.push(args),
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })

  try {
    const placeholder = '[Depth limit reached while serializing display result]'

    assert.deepEqual(contextRetrievalReferences.collectReferencedLogPaths(placeholder, placeholder), [])
    assert.deepEqual(
      contextRetrievalReferences.collectReferencedArtifactPaths(placeholder, placeholder),
      []
    )
    assert.equal(debugCalls.length, 0)
  } finally {
    Reflect.set(globalThis, 'Log', originalLog)
  }
})

test('ContextRetrievalReferences rejects artifact paths that escape through parent segments', () => {
  const escapingArtifactPath = `${join(
    tmpdir(),
    'velaros-context-artifact-escape',
    '.velaros',
    'artifacts'
  )  }/../secret.txt`

  assert.equal(contextRetrievalReferences.isInternalArtifactPath(escapingArtifactPath), false)
})

test('ChatContextRetrievalService returns internal artifact manifests without requiring a path reread', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-context-artifact-'))
  const artifactDir = join(dir, '.velaros', 'artifacts', 'markdown')
  const artifactPath = join(artifactDir, 'report.md')
  await mkdir(artifactDir, { recursive: true })
  await writeFile(artifactPath, '# Report\n\nImportant artifact summary\n', 'utf-8')

  try {
    const service = new ChatContextRetrievalService(
      {
        loadSessionPayloads: async () => ({
          sessionId: 'session-1',
          userMessages: {},
          assistantMessages: {},
          toolResults: {
            'tool-artifact': {
              serializedResult: JSON.stringify({
                created: true,
                type: 'markdown',
                path: artifactPath,
              }),
              displayResult: { path: artifactPath },
            },
          },
        }),
      } as any,
      {
        loadSessionMessages: async () => [],
      } as any
    )

    const result = await service.retrieveContextPayload({
      sessionId: 'session-1',
      handleId: 'tool:tool-artifact',
      reason: 'Need artifact metadata',
    })

    assert.equal(result.found, true)
    assert.match(result.content ?? '', /referencedArtifacts/)
    assert.match(result.content ?? '', /Important artifact summary/)
    assert.equal(Array.isArray(result.metadata?.referencedArtifacts), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ChatContextRetrievalService retrieves saved message payloads', async () => {
  const message: ChatMessage = {
    id: 'message-1',
    role: 'user',
    blocks: [{ type: 'text', text: 'please continue the migration' }],
    timestamp: 123,
  }
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessage: async () => message,
      loadSessionMessages: async () => [message],
    } as any
  )

  const result = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'message:0',
    reason: 'Need older user instruction',
  })

  assert.equal(result.found, true)
  assert.equal(result.kind, 'message')
  assert.match(result.content ?? '', /please continue the migration/)
  assert.equal(result.metadata?.messageId, 'message-1')
})

test('ChatContextRetrievalService retrieves message payloads without loading the full timeline', async () => {
  const message: ChatMessage = {
    id: 'message-2',
    role: 'assistant',
    blocks: [{ type: 'text', text: 'single chunk lookup' }],
    timestamp: 456,
  }
  let loadedIndex: Nullable<number> = null
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessage: async (_sessionId: string, index: number) => {
        loadedIndex = index
        return message
      },
      loadSessionMessages: async () => {
        throw new Error('message retrieve should not load the full timeline')
      },
    } as any
  )

  const result = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'message:2',
    reason: 'Need one message',
  })

  assert.equal(loadedIndex, 2)
  assert.equal(result.found, true)
  assert.equal(result.metadata?.messageId, 'message-2')
  assert.match(result.content ?? '', /single chunk lookup/)
})

test('ChatContextRetrievalService rejects malformed message handles instead of truncating index', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [
        {
          id: 'message-0',
          role: 'user',
          blocks: [{ type: 'text', text: 'first message' }],
          timestamp: 1,
        },
        {
          id: 'message-1',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'second message' }],
          timestamp: 2,
        },
      ],
    } as any
  )

  const result = await service.retrieveContextPayload({
    sessionId: 'session-1',
    handleId: 'message:1abc',
    reason: 'Malformed message handle should not resolve',
  })

  assert.equal(result.found, false)
  assert.equal(result.kind, 'message')
  assert.match(result.warning ?? '', /索引无效/)
})

test('ChatContextRetrievalService searches visible conversation history', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [
        {
          id: 'message-1',
          role: 'user',
          blocks: [{ type: 'text', text: 'Need to preserve Context OS evidence ledger' }],
          timestamp: 100,
        },
        {
          id: 'message-2',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'Unrelated response' }],
          timestamp: 101,
        },
      ],
    } as any
  )

  const result = await service.searchConversationHistory({
    sessionId: 'session-1',
    query: 'evidence ledger',
  })

  assert.equal(result.items.length, 1)
  assert.equal(result.items[0]?.handleId, 'message:0')
  assert.match(result.items[0]?.matchedText ?? '', /evidence ledger/i)
})

test('ChatContextRetrievalService searches only the requested workspace context timeline', async () => {
  const loadedWorkspaceContextIds: Array<LooseOptional<string>> = []
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async (_sessionId: string, workspaceContextId?: LooseOptional<string>) => {
        loadedWorkspaceContextIds.push(workspaceContextId)
        if (workspaceContextId === 'ctx-alpha') return [
            {
              id: 'message-alpha',
              role: 'user',
              blocks: [{ type: 'text', text: 'alpha isolated timeline' }],
              timestamp: 100,
            },
          ]

        return [
          {
            id: 'message-alpha',
            role: 'user',
            blocks: [{ type: 'text', text: 'alpha isolated timeline' }],
            timestamp: 100,
          },
          {
            id: 'message-beta',
            role: 'user',
            blocks: [{ type: 'text', text: 'beta isolated timeline' }],
            timestamp: 101,
          },
        ]
      },
    } as any
  )

  const result = await service.searchConversationHistory({
    sessionId: 'session-1',
    workspaceContextId: 'ctx-alpha',
    query: 'isolated timeline',
  } as any)

  assert.deepEqual(loadedWorkspaceContextIds, ['ctx-alpha'])
  assert.deepEqual(result.items.map((item) => item.messageId), ['message-alpha'])
})

test('ChatContextRetrievalService diagnostics use the requested workspace context index', async () => {
  const loadedWorkspaceContextIds: Array<LooseOptional<string>> = []
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async (_sessionId: string, workspaceContextId?: LooseOptional<string>) => {
        loadedWorkspaceContextIds.push(workspaceContextId)
        return workspaceContextId === 'ctx-alpha'
          ? [
              {
                id: 'message-alpha',
                role: 'user',
                blocks: [{ type: 'text', text: 'alpha isolated diagnostics' }],
                timestamp: 100,
              },
            ]
          : [
              {
                id: 'message-beta',
                role: 'user',
                blocks: [{ type: 'text', text: 'beta isolated diagnostics' }],
                timestamp: 101,
              },
            ]
      },
    } as any
  )

  const diagnostics = await service.getRetrievalIndexDiagnostics('session-1', 'ctx-alpha')

  assert.deepEqual(loadedWorkspaceContextIds, ['ctx-alpha'])
  assert.equal(diagnostics?.sessionId, 'session-1')
  assert.equal(diagnostics?.workspaceContextId, 'ctx-alpha')
  assert.equal(diagnostics?.messageCount, 1)
  assert.equal(diagnostics?.indexPath, 'workspace-context:ctx-alpha')
})

test('ChatContextRetrievalService blocks tool payload handles outside the requested workspace context', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          'tool-alpha': {
            toolCallId: 'tool-alpha',
            toolName: 'workspace-read',
            serializedResult: 'alpha payload',
            displayResult: { value: 'alpha payload' },
          },
          'tool-beta': {
            toolCallId: 'tool-beta',
            toolName: 'workspace-read',
            serializedResult: 'beta payload',
            displayResult: { value: 'beta payload' },
          },
        },
      }),
      loadToolPayload: async (_sessionId: string, key: string) => ({
        toolCallId: key,
        toolName: 'workspace-read',
        serializedResult: key === 'tool-beta' ? 'beta payload' : 'alpha payload',
        displayResult: { value: key },
      }),
    } as any,
    {
      loadSessionMessages: async (_sessionId: string, workspaceContextId?: LooseOptional<string>) =>
        workspaceContextId === 'ctx-alpha'
          ? [
              {
                id: 'message-alpha',
                role: 'assistant',
                blocks: [
                  {
                    type: 'tool-call',
                    toolCallId: 'tool-alpha',
                    toolName: 'workspace-read',
                    args: {},
                    result: { value: 'alpha payload' },
                  },
                ],
                timestamp: 100,
              },
            ]
          : [],
    } as any
  )

  const result = await service.retrieveContextPayload({
    sessionId: 'session-1',
    workspaceContextId: 'ctx-alpha',
    handleId: 'tool:tool-beta',
    reason: 'Attempt to read another workspace context payload',
  } as any)

  assert.equal(result.found, false)
  assert.equal(result.kind, 'tool-result')
  assert.match(result.warning ?? '', /当前工作区上下文/)
})

test('ChatContextRetrievalService explains empty conversation history search results', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [
        {
          id: 'message-1',
          role: 'user',
          blocks: [{ type: 'text', text: 'Need to preserve Context OS evidence ledger' }],
          timestamp: 100,
        },
      ],
    } as any
  )

  const first = await service.searchConversationHistory({
    sessionId: 'session-1',
    query: 'unseen widget regression',
  })
  const second = await service.searchConversationHistory({
    sessionId: 'session-1',
    query: 'unseen widget regression',
  })

  assert.equal(first.items.length, 0)
  assert.equal(first.retryHints?.some((hint) => hint.includes('不代表')), true)
  assert.match(first.warning ?? '', /不代表/)
  assert.match(second.warning ?? '', /已搜索过/)
  assert.match(second.warning ?? '', /不代表/)
})

test('ChatContextRetrievalService persists and reuses a fresh retrieval index', async () => {
  let loadMessagesCount = 0
  let loadPayloadsCount = 0
  let savedIndex: Nullable<ChatContextRetrievalIndexSnapshot> = null
  const indexStore: ChatContextRetrievalIndexStore = {
    loadFresh: async () => savedIndex,
    save: async (_sessionId, snapshot) => {
      savedIndex = snapshot
    },
  }
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => {
        loadPayloadsCount += 1
        return {
          sessionId: 'session-1',
          userMessages: {},
          assistantMessages: {},
          toolResults: {},
        }
      },
    } as any,
    {
      loadSessionMessages: async () => {
        loadMessagesCount += 1
        return [
          {
            id: 'message-1',
            role: 'user',
            blocks: [{ type: 'text', text: 'Persistent Context OS retrieval index' }],
            timestamp: 100,
          },
        ]
      },
      loadSessionContextSnapshot: async () => ({
        contextView: null,
        evidenceLedger: [],
      }),
    } as any,
    indexStore
  )

  const first = await service.searchConversationHistory({
    sessionId: 'session-1',
    query: 'retrieval index',
  })
  const second = await service.searchConversationHistory({
    sessionId: 'session-1',
    query: 'Context OS',
  })

  assert.equal(first.items.length, 1)
  assert.equal(second.items.length, 1)
  assert.equal(first.trace.scoreStats.buckets.reduce((total, bucket) => total + bucket.count, 0), 1)
  assert.equal(loadMessagesCount, 1)
  assert.equal(loadPayloadsCount, 1)
  const storedIndex = savedIndex as Nullable<ChatContextRetrievalIndexSnapshot>
  assert.ok(storedIndex)
  assert.equal(storedIndex.messages.length, 1)
})

test('ChatContextRetrievalService coalesces concurrent retrieval index rebuilds per session', async () => {
  let loadMessagesCount = 0
  let releaseBuild!: () => void
  const buildGate = new Promise<void>((resolve) => {
    releaseBuild = resolve
  })
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => {
        loadMessagesCount += 1
        await buildGate
        return [
          {
            id: 'message-1',
            role: 'user',
            blocks: [{ type: 'text', text: 'Concurrent Context OS rebuild' }],
            timestamp: 100,
          },
        ]
      },
      loadSessionContextSnapshot: async () => ({
        contextView: null,
        evidenceLedger: [],
      }),
    } as any,
    {
      loadFresh: async () => null,
      save: async () => undefined,
    }
  )

  const first = service.searchConversationHistory({
    sessionId: 'session-1',
    query: 'Context OS',
  })
  const second = service.searchConversationHistory({
    sessionId: 'session-1',
    query: 'rebuild',
  })
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(loadMessagesCount, 1)

  releaseBuild()
  const results = await Promise.all([first, second])

  assert.equal(results[0]?.items.length, 1)
  assert.equal(results[1]?.items.length, 1)
  assert.equal(loadMessagesCount, 1)
})

test('ChatContextRetrievalService exposes retrieval index diagnostics when available', async () => {
  const diagnostics: ChatContextRetrievalIndexDiagnostics = {
    sessionId: 'session-1',
    indexPath: '/tmp/.velaros-context-retrieval-index.json',
    exists: true,
    fresh: true,
    staleReason: null,
    builtAt: 100,
    sourceFingerprint: {
      stateMtimeMs: 10,
      payloadMtimeMs: 20,
      payloadFingerprint: 'payload-a',
    },
    currentFingerprint: {
      stateMtimeMs: 10,
      payloadMtimeMs: 20,
      payloadFingerprint: 'payload-a',
    },
    messageCount: 2,
    toolPayloadCount: 1,
    evidenceCount: 1,
    logReferenceCount: 1,
    artifactReferenceCount: 0,
    lastLoadSource: 'fresh-index',
    lastBuildDurationMs: null,
    lastBuiltAt: 100,
    recentQueries: [],
  }
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any,
    {
      loadFresh: async () => null,
      save: async () => undefined,
      getDiagnostics: async () => diagnostics,
    }
  )

  const result = await service.getRetrievalIndexDiagnostics('session-1')

  assert.equal(result?.fresh, true)
  assert.equal(result?.messageCount, 2)
  assert.equal(result?.logReferenceCount, 1)
  assert.equal(result?.lastLoadSource, 'fresh-index')
})

test('ChatContextRetrievalService repairs missing retrieval index during diagnostics', async () => {
  let savedIndex: Nullable<ChatContextRetrievalIndexSnapshot> = null
  let diagnosticsCalls = 0
  let loadMessagesCount = 0
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => {
        loadMessagesCount += 1
        return [
          {
            id: 'message-1',
            role: 'user',
            blocks: [{ type: 'text', text: 'Need retrieval diagnostics to self repair' }],
            timestamp: 100,
          },
        ]
      },
      loadSessionContextSnapshot: async () => ({
        contextView: null,
        evidenceLedger: [],
      }),
    } as any,
    {
      loadFresh: async () => savedIndex,
      save: async (_sessionId, snapshot) => {
        savedIndex = snapshot
      },
      getDiagnostics: async () => {
        diagnosticsCalls += 1
        if (!savedIndex) return {
            sessionId: 'session-1',
            indexPath: '/tmp/.velaros-context-retrieval-index.json',
            exists: false,
            fresh: false,
            staleReason: 'missing-index',
            builtAt: null,
            sourceFingerprint: null,
            currentFingerprint: {
              stateMtimeMs: null,
              payloadMtimeMs: null,
              payloadFingerprint: null,
            },
            messageCount: 0,
            toolPayloadCount: 0,
            evidenceCount: 0,
            logReferenceCount: 0,
            artifactReferenceCount: 0,
            lastLoadSource: 'missing-index',
            lastBuildDurationMs: null,
            lastBuiltAt: null,
            recentQueries: [],
          }

        return {
          sessionId: 'session-1',
          indexPath: '/tmp/.velaros-context-retrieval-index.json',
          exists: true,
          fresh: true,
          staleReason: null,
          builtAt: savedIndex.builtAt,
          sourceFingerprint: savedIndex.sourceFingerprint,
          currentFingerprint: savedIndex.sourceFingerprint,
          messageCount: savedIndex.messages.length,
          toolPayloadCount: savedIndex.toolPayloads.length,
          evidenceCount: savedIndex.evidence.length,
          logReferenceCount: 0,
          artifactReferenceCount: 0,
          lastLoadSource: 'fresh-index',
          lastBuildDurationMs: null,
          lastBuiltAt: savedIndex.builtAt,
          recentQueries: [],
        }
      },
    }
  )

  const result = await service.getRetrievalIndexDiagnostics('session-1')

  assert.equal(result?.fresh, true)
  assert.equal(result?.messageCount, 1)
  assert.equal(result?.lastLoadSource, 'rebuilt-index')
  assert.equal(typeof result?.lastBuildDurationMs, 'number')
  assert.equal(loadMessagesCount, 1)
  assert.equal(diagnosticsCalls, 2)
  const storedIndex = savedIndex as Nullable<ChatContextRetrievalIndexSnapshot>
  assert.equal(storedIndex?.messages.length, 1)
})

test('ChatContextRetrievalService warns on repeated scoped history searches and exposes query traces', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [
        {
          id: 'message-1',
          role: 'user',
          blocks: [{ type: 'text', text: 'Need Context OS retrieval loop guard' }],
          timestamp: 100,
        },
      ],
      loadSessionContextSnapshot: async () => ({
        contextView: null,
        evidenceLedger: [],
      }),
    } as any,
    {
      loadFresh: async () => null,
      save: async () => undefined,
      getDiagnostics: async () => ({
        sessionId: 'session-1',
        indexPath: '/tmp/.velaros-context-retrieval-index.json',
        exists: false,
        fresh: false,
        staleReason: 'missing-index',
        builtAt: null,
        sourceFingerprint: null,
        currentFingerprint: {
          stateMtimeMs: null,
          payloadMtimeMs: null,
          payloadFingerprint: null,
        },
        messageCount: 0,
        toolPayloadCount: 0,
        evidenceCount: 0,
        logReferenceCount: 0,
        artifactReferenceCount: 0,
        lastLoadSource: 'missing-index',
        lastBuildDurationMs: null,
        lastBuiltAt: null,
        recentQueries: [],
      }),
    }
  )

  const first = await service.searchConversationHistory({
    sessionId: 'session-1',
    retrievalScopeId: 'execution-1',
    query: 'retrieval loop guard',
  })
  const second = await service.searchConversationHistory({
    sessionId: 'session-1',
    retrievalScopeId: 'execution-1',
    query: 'loop guard retrieval',
  })
  const diagnostics = await service.getRetrievalIndexDiagnostics('session-1')

  assert.equal(first.trace.repeated, false)
  assert.equal(second.trace.repeated, true)
  assert.equal(second.trace.retrievalCount, 2)
  assert.match(second.warning ?? '', /已搜索过/)
  assert.equal(diagnostics?.recentQueries.length, 2)
  assert.equal(diagnostics?.recentQueries.at(-1)?.repeated, true)
  assert.equal(diagnostics?.lastLoadSource, 'rebuilt-index')
  assert.equal(typeof diagnostics?.lastBuildDurationMs, 'number')
  assert.ok((diagnostics?.recentQueries.at(-1)?.scoreStats.average ?? 0) > 0)
})

test('ChatContextRetrievalService bounds query counts and index telemetry', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
    } as any,
    {
      loadFresh: async (sessionId) => createEmptyRetrievalIndex(sessionId),
      save: async () => undefined,
    },
    {
      maxIndexBuildTelemetrySessions: 2,
      queryTrace: {
        maxQueryCountEntries: 2,
      },
    }
  )

  for (let index = 0; index < 6; index += 1) {
    await service.searchConversationHistory({
      sessionId: `session-${index}`,
      query: `unique bounded query ${index}`,
    })
  }

  const internals = service as unknown as {
    indexBuildTelemetryBySession: { size: number }
    queryTraceStore: { queryCounts: { size: number } }
  }
  assert.equal(internals.indexBuildTelemetryBySession.size, 2)
  assert.equal(internals.queryTraceStore.queryCounts.size, 2)
})

test('ChatContextRetrievalService ranks history by path, symbols, errors, and recency', async () => {
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [
        {
          id: 'message-1',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'Old note about Context OS migration.' }],
          timestamp: 100,
        },
        {
          id: 'message-2',
          role: 'assistant',
          blocks: [
            {
              type: 'text',
              text:
                'BASE_REVISION_MISMATCH in src/main/chat/ContextRetrievalService.ts while updating rankContextText.',
            },
          ],
          timestamp: 200,
        },
      ],
    } as any
  )

  const result = await service.searchConversationHistory({
    sessionId: 'session-1',
    query: 'ContextRetrievalService.ts rankContextText BASE_REVISION_MISMATCH',
  })

  assert.equal(result.items[0]?.handleId, 'message:1')
  assert.ok(result.items[0]?.matchReasons.includes('路径重合'))
  assert.ok(result.items[0]?.matchReasons.includes('符号重合'))
  assert.ok(result.items[0]?.matchReasons.includes('错误指纹'))
  assert.equal(result.items[0]?.errorFingerprint?.includes('base_revision_mismatch'), true)
})

test('ChatContextRetrievalService reads evidence from the Context OS snapshot', async () => {
  const evidence: ChatContextEvidenceRecord = {
    id: 'evidence-1',
    toolCallId: 'tool-read',
    toolName: 'ws_read',
    kind: 'file-read',
    importance: 'pinned',
    lifecycle: 'reread-required',
    createdAt: 100,
    summary: 'Stale read src/main.ts',
    path: 'src/main.ts',
    revision: 'rev-1',
    contentHash: 'hash',
    excerpt: 'old contents',
    fullPayloadRef: 'tool:tool-read',
    freshness: 'stale',
  }
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
      loadSessionContextSnapshot: async () => ({
        contextView: {
          evidenceLedger: [evidence],
        },
        evidenceLedger: [],
      }),
    } as any
  )

  const result = await service.readEvidence({
    sessionId: 'session-1',
    evidenceId: 'evidence-1',
  })

  assert.equal(result.found, true)
  assert.equal(result.payloadHandleId, 'tool:tool-read')
  assert.match(result.warning ?? '', /重读/)
})

test('ChatContextRetrievalService lets runtime evidence replace stale compacted evidence with the same id', async () => {
  const compactedEvidence: ChatContextEvidenceRecord = {
    id: 'evidence-1',
    toolCallId: 'old-tool-read',
    toolName: 'ws_read',
    kind: 'file-read',
    importance: 'pinned',
    lifecycle: 'reread-required',
    createdAt: 100,
    summary: 'Old stale read src/main.ts',
    path: 'src/main.ts',
    revision: 'old-rev',
    contentHash: 'old-hash',
    excerpt: 'old contents',
    fullPayloadRef: 'tool:old-tool-read',
    freshness: 'stale',
  }
  const runtimeEvidence: ChatContextEvidenceRecord = {
    ...compactedEvidence,
    toolCallId: 'new-tool-read',
    lifecycle: 'active',
    createdAt: 200,
    summary: 'Fresh read src/main.ts',
    revision: 'new-rev',
    contentHash: 'new-hash',
    excerpt: 'new contents',
    fullPayloadRef: 'tool:new-tool-read',
    freshness: 'fresh',
  }
  const service = new ChatContextRetrievalService(
    {
      loadSessionPayloads: async () => ({
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }),
    } as any,
    {
      loadSessionMessages: async () => [],
      loadSessionContextSnapshot: async () => ({
        contextView: {
          evidenceLedger: [compactedEvidence],
        },
        evidenceLedger: [runtimeEvidence],
      }),
    } as any
  )

  const result = await service.readEvidence({
    sessionId: 'session-1',
    evidenceId: 'evidence-1',
  })

  assert.equal(result.found, true)
  assert.equal(result.evidence?.revision, 'new-rev')
  assert.equal(result.payloadHandleId, 'tool:new-tool-read')
  assert.equal(result.warning, null)
})

test('ChatContextRetrievalService searches referenced terminal output', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-context-terminal-search-'))
  const logPath = join(dir, 'vela-command-terminal-search.log')
  await writeFile(logPath, 'compile ok\nfatal context os regression\n', 'utf-8')

  try {
    const service = new ChatContextRetrievalService(
      {
        loadSessionPayloads: async () => ({
          sessionId: 'session-1',
          userMessages: {},
          assistantMessages: {},
          toolResults: {
            'tool-terminal': {
              serializedResult: JSON.stringify({ logPath }),
              displayResult: { logPath },
            },
          },
        }),
    } as any,
      {
        loadSessionMessages: async () => [],
    } as any
    )

    const result = await service.searchTerminalOutput({
      sessionId: 'session-1',
      query: 'fatal regression',
    })

    assert.equal(result.items.length, 1)
    assert.equal(result.items[0]?.handleId, 'tool:tool-terminal')
    assert.ok(result.items[0]?.matchReasons.includes('错误指纹'))
    assert.match(result.items[0]?.snippet ?? '', /fatal context os regression/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ChatContextRetrievalService explains empty terminal output search results', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-context-terminal-empty-'))
  const logPath = join(dir, 'vela-command-context-empty.log')
  await writeFile(logPath, 'compile ok\n', 'utf-8')

  try {
    const service = new ChatContextRetrievalService(
      {
        loadSessionPayloads: async () => ({
          sessionId: 'session-1',
          userMessages: {},
          assistantMessages: {},
          toolResults: {
            'tool-terminal': {
              serializedResult: JSON.stringify({ logPath }),
              displayResult: { logPath },
            },
          },
        }),
      } as any,
      {
        loadSessionMessages: async () => [],
      } as any
    )

    const result = await service.searchTerminalOutput({
      sessionId: 'session-1',
      query: 'fatal missing regression',
    })

    assert.equal(result.items.length, 0)
    assert.equal(result.retryHints?.some((hint) => hint.includes('不代表')), true)
    assert.equal(result.retryHints?.some((hint) => hint.includes('kind=conversation')), true)
    assert.match(result.warning ?? '', /不代表/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ChatContextRetrievalService reuses terminal log reads across payloads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-context-terminal-cache-'))
  const logPath = join(dir, 'vela-command-terminal-cache.log')
  await writeFile(logPath, 'compile ok\nfatal shared terminal regression\n', 'utf-8')

  try {
    const service = new ChatContextRetrievalService(
      {
        loadSessionPayloads: async () => ({
          sessionId: 'session-1',
          userMessages: {},
          assistantMessages: {},
          toolResults: {
            'tool-terminal-a': {
              serializedResult: JSON.stringify({ logPath }),
              displayResult: { logPath },
            },
            'tool-terminal-b': {
              serializedResult: JSON.stringify({ logPath }),
              displayResult: { logPath },
            },
          },
        }),
      } as any,
      {
        loadSessionMessages: async () => [],
      } as any
    )
    const reader = (service as any).referenceReader
    const originalReadReferencedLogs = reader.readReferencedLogs.bind(reader)
    const readPaths: string[] = []
    let readCalls = 0
    reader.readReferencedLogs = async (references: Array<{ path: string }>, totalBudgetChars: number) => {
      readCalls += 1
      readPaths.push(...references.map((reference) => reference.path))
      return originalReadReferencedLogs(references, totalBudgetChars)
    }

    const result = await service.searchTerminalOutput({
      sessionId: 'session-1',
      query: 'fatal shared regression',
    })

    assert.equal(readCalls, 1)
    assert.deepEqual(readPaths, [logPath])
    assert.equal(result.items.length, 2)
    assert.deepEqual(
      result.items.map((item) => item.handleId).sort(),
      ['tool:tool-terminal-a', 'tool:tool-terminal-b']
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ChatContextRetrievalService bounds terminal log reads with indexed payload candidates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-context-terminal-bound-'))

  try {
    const toolPayloads = await Promise.all(
      Array.from({ length: 10 }, async (_, index) => {
        const logPath = join(dir, `terminal-${index}.log`)
        await writeFile(
          logPath,
          index === 8
            ? 'fatal indexed terminal needle\n'
            : `ordinary terminal output ${index}\n`,
          'utf-8'
        )
        return {
          handleId: `tool:tool-terminal-${index}`,
          toolCallId: `tool-terminal-${index}`,
          searchableText: index === 8 ? 'needle from indexed payload' : `ordinary payload ${index}`,
          logReferences: [{ path: logPath, source: 'displayResult.logPath' }],
          artifactReferences: [],
        }
      })
    )
    const index = {
      ...createEmptyRetrievalIndex('session-1'),
      toolPayloads,
    }
    const service = new ChatContextRetrievalService(
      {
        loadSessionPayloads: async () => ({
          sessionId: 'session-1',
          userMessages: {},
          assistantMessages: {},
          toolResults: {},
        }),
      } as any,
      {
        loadSessionMessages: async () => [],
      } as any,
      {
        loadFresh: async () => index,
        save: async () => undefined,
      },
      {
        maxTerminalOutputPayloadCandidates: 3,
      }
    )
    const reader = (service as any).referenceReader
    const originalReadReferencedLogs = reader.readReferencedLogs.bind(reader)
    let readCalls = 0
    reader.readReferencedLogs = async (references: Array<{ path: string }>, totalBudgetChars: number) => {
      readCalls += 1
      return originalReadReferencedLogs(references, totalBudgetChars)
    }

    const result = await service.searchTerminalOutput({
      sessionId: 'session-1',
      query: 'needle',
    })

    assert.ok(readCalls <= 3)
    assert.equal(result.items[0]?.handleId, 'tool:tool-terminal-8')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
