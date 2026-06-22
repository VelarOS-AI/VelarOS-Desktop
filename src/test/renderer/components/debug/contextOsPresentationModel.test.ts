/**
 * @test-meta
 * title: Context OS presentation model
 * summary: Renderer debug panel keeps Context OS visible UI high-signal while preserving structured export data.
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildContextOSPresentationModel,
  shouldShowContextOSRetrievalQuery,
} from '../../../../renderer/src/components/debug/context/contextOSPresentationModel'
import { buildStructuredDebugDownloadPackage } from '../../../../renderer/src/components/debug/panel/debugDownloadPackage'

const now = 1_717_000_000_000

function createUsageEstimate(): any {
  return {
    turn: 4,
    model: 'ultra',
    estimatedTokens: 162_000,
    estimatedChars: 648_000,
    contextWindow: 200_000,
    usableContextWindow: 180_000,
    reservedOutputTokens: 20_000,
    tokenPercent: 90,
    payloadPercent: 12,
    percent: 90,
    source: 'provider-request-compiler',
    pressureKind: 'mixed',
    timestamp: now,
    ledger: [
      {
        id: 'history:large',
        zone: 'history',
        chars: 280_000,
        estimatedTokens: 70_000,
        action: 'inline',
        reason: 'recent transcript',
      },
      {
        id: 'tool:payload',
        zone: 'tool-payloads',
        chars: 120_000,
        estimatedTokens: 30_000,
        action: 'reference',
        reason: 'tool payload reference',
      },
      {
        id: 'system:prompt',
        zone: 'system-prompt',
        chars: 80_000,
        estimatedTokens: 20_000,
        action: 'inline',
        reason: 'system prompt',
      },
    ],
    attentionTrace: [],
  }
}

function createRetrievalDiagnostics(): any {
  const scoreStats = {
    min: 0,
    max: 1,
    average: 0.5,
    buckets: [
      { label: '0-.25', min: 0, max: 0.25, count: 1 },
      { label: '.25-.5', min: 0.25, max: 0.5, count: 2 },
      { label: '.5-1', min: 0.5, max: 1, count: 3 },
    ],
  }

  return {
    sessionId: 'session-debug',
    indexPath: '/tmp/index.json',
    exists: true,
    fresh: false,
    staleReason: 'message fingerprint changed',
    builtAt: now - 10_000,
    sourceFingerprint: null,
    currentFingerprint: { messageCount: 12, toolPayloadCount: 4, hash: 'current' },
    messageCount: 12,
    toolPayloadCount: 4,
    evidenceCount: 8,
    logReferenceCount: 2,
    artifactReferenceCount: 1,
    lastLoadSource: 'stale-index',
    lastBuildDurationMs: 42,
    lastBuiltAt: now - 10_000,
    recentQueries: [
      {
        id: 'query-normal',
        kind: 'memory',
        query: 'normal successful query',
        normalizedQuery: 'normal successful query',
        requestedAt: now - 3000,
        retrievalScopeKey: 'scope',
        retrievalCount: 1,
        matchedCount: 10,
        returnedCount: 4,
        topScore: 0.91,
        scoreStats,
        matchReasons: ['strong lexical match'],
        warning: null,
      },
      {
        id: 'query-warning',
        kind: 'memory',
        query: 'duplicate search',
        normalizedQuery: 'duplicate search',
        requestedAt: now - 2000,
        retrievalScopeKey: 'scope',
        retrievalCount: 4,
        matchedCount: 9,
        returnedCount: 3,
        topScore: 0.62,
        scoreStats,
        matchReasons: ['repeat'],
        warning: 'Repeated query in same retrieval scope',
      },
      {
        id: 'query-low-score',
        kind: 'memory',
        query: 'weak result',
        normalizedQuery: 'weak result',
        requestedAt: now - 1000,
        retrievalScopeKey: 'scope',
        retrievalCount: 1,
        matchedCount: 2,
        returnedCount: 1,
        topScore: 0.19,
        scoreStats,
        matchReasons: [],
        warning: null,
      },
    ],
  }
}

function createContextView(): any {
  return {
    id: 'view-active',
    parentViewId: null,
    sessionId: 'session-debug',
    trigger: 'manual',
    createdAt: now - 500,
    model: 'ultra',
    sourceGraph: { sources: [{ id: 'source-1', kind: 'message' }] },
    sourceMessageCount: 20,
    sourceLastMessageId: 'm20',
    sourceLastMessageTimestamp: now - 600,
    coveredMessageCount: 18,
    messages: [{ role: 'system', content: 'compacted context' }],
    estimatedBefore: { estimatedTokens: 180_000, estimatedChars: 720_000, percent: 100 },
    estimatedAfter: { estimatedTokens: 82_000, estimatedChars: 328_000, percent: 45.5 },
    removedMessages: 8,
    passes: 2,
    keptRecentTurns: 3,
    targetPercent: 70,
    usageSource: 'estimate',
    pipeline: {
      id: 'pipeline-1',
      profile: 'balanced',
      startedAt: now - 700,
      finishedAt: now - 600,
      stages: [
        { id: 'collect', status: 'completed', required: true },
        { id: 'summarize', status: 'skipped', required: false, reason: 'below threshold' },
      ],
    },
    protectedEvidenceIds: ['e1'],
    droppedRanges: [],
    tokenStats: {
      before: { estimatedTokens: 180_000, estimatedChars: 720_000, percent: 100 },
      after: { estimatedTokens: 82_000, estimatedChars: 328_000, percent: 45.5 },
      source: 'estimate',
      confidence: 'medium',
    },
    rollbackMeta: {
      parentViewId: null,
      sourceMessageCount: 20,
      sourceLastMessageId: 'm20',
      sourceLastMessageTimestamp: now - 600,
      canRollback: true,
      invalidationReasons: [],
    },
    evidenceLedger: [
      {
        id: 'e1',
        kind: 'file',
        importance: 'pinned',
        lifecycle: 'active',
        freshness: 'fresh',
        summary: 'Architecture note',
        path: '/repo/docs/architecture.md',
        excerpt: 'High value evidence',
      },
      {
        id: 'e2',
        kind: 'message',
        importance: 'supporting',
        lifecycle: 'active',
        freshness: 'fresh',
        summary: 'Older context',
      },
    ],
    retrievalHandles: [
      {
        id: 'h1',
        kind: 'memory',
        label: 'Runtime memory',
        priority: 0.91,
        estimatedChars: 4200,
        summary: 'Recovered runtime facts',
      },
    ],
    debugTrace: [{ target: 'message:1', action: 'retain', score: 0.8 }],
  }
}

function createGovernanceReport(): any {
  return {
    sessionId: 'session-debug',
    generatedAt: now,
    activeCount: 4,
    completedCount: 2,
    archivedCount: 1,
    maxActiveArtifacts: 5,
    summary: 'One stale active artifact',
    suggestions: [
      {
        id: 'keep-1',
        artifactId: 'a1',
        kind: 'plan',
        status: 'active',
        title: 'Keep this',
        action: 'keep',
        severity: 'low',
        score: 0.1,
        reason: 'still useful',
        ageMs: 100,
        inactiveMs: 0,
      },
      {
        id: 'archive-1',
        artifactId: 'a2',
        kind: 'decision',
        status: 'active',
        title: 'Archive this',
        action: 'suggest-archive',
        severity: 'high',
        score: 0.92,
        reason: 'stale',
        ageMs: 1000,
        inactiveMs: 900,
      },
    ],
  }
}

test('ContextOS presentation model keeps only high-signal visible diagnostics', () => {
  const model = buildContextOSPresentationModel({
    locale: 'en-US',
    contextView: createContextView(),
    contextViews: [createContextView()],
    retrievalIndexDiagnostics: createRetrievalDiagnostics(),
    activeContextGovernanceReport: createGovernanceReport(),
    lastContextUsageEstimate: createUsageEstimate(),
  })

  assert.equal(model.overview.tokenPercent, 90)
  assert.equal(model.overview.contextViewId, 'view-active')
  assert.equal(model.pressureZones[0]?.zone, 'history')
  assert.equal(model.pressureZones[1]?.zone, 'tool-payloads')
  assert.deepEqual(
    model.retrievalQueries.map((query) => query.id),
    ['query-low-score', 'query-warning']
  )
  assert.deepEqual(
    model.governanceSuggestions.map((suggestion) => suggestion.id),
    ['archive-1']
  )
  assert.deepEqual(
    model.pipelineStages.map((stage) => stage.id),
    ['collect', 'summarize']
  )
  assert.deepEqual(
    model.evidenceRecords.map((record) => record.id),
    ['e1', 'e2']
  )
})

test('retrieval query visibility ignores ordinary successful lookups', () => {
  const diagnostics = createRetrievalDiagnostics()

  assert.equal(shouldShowContextOSRetrievalQuery(diagnostics.recentQueries[0]), false)
  assert.equal(shouldShowContextOSRetrievalQuery(diagnostics.recentQueries[1]), true)
  assert.equal(shouldShowContextOSRetrievalQuery(diagnostics.recentQueries[2]), true)
})

test('structured debug download package preserves full data and redacts secrets', () => {
  const pkg = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: 'session-debug',
    activeModule: 'context',
    snapshot: {
      turnContexts: [
        {
          id: 'turn-secret',
          timestamp: now,
          turn: 4,
          roleId: 'coder',
          roleLabel: 'Coder',
          roleDescription: '',
          workflowType: 'coding-task',
          roleExpectedOutput: 'implementation',
          roleSkillMarkdown: '',
          roleRouteNote: '',
          roleRuntimeModel: {
            provider: 'airjelly',
            model: 'pro',
            providerModel: 'anthropic/claude-sonnet-4-5',
            contextWindow: 200_000,
            resolutionSource: 'chat-config',
            resolutionTrace: [
              {
                provider: 'airjelly',
                model: 'pro',
                providerModel: 'anthropic/claude-sonnet-4-5',
                status: 'selected',
              },
            ],
          },
          systemPrompt: 'system api_key=sk-very-secret',
          devEnvironmentContext: null,
          stableCutoff: 0,
          promptSegments: [],
          skippedPromptSegments: [],
          recalledMemories: [],
          messages: [{ role: 'user', content: 'password=correct-horse-battery-staple' }],
          allowedTools: [],
          enabledToolCategories: [],
          clientRequest: [
            {
              role: 'user',
              content:
                'raw request payload visible for external inspection password=correct-horse-battery-staple',
            },
          ],
          assistantResponse: [
            {
              type: 'text',
              text: 'raw response payload visible for external inspection token=ghp_secret1234567890',
            },
          ],
        },
      ] as any,
      trace: [
        {
          id: 'trace-session',
          kind: 'tool-start',
          timestamp: now,
          sessionId: 'session-debug',
        },
      ] as any,
      executionGraph: null,
      runtime: {
        status: 'idle',
        lastError: null,
        secretToken: 'ghp_secret1234567890',
      } as any,
      isStreaming: false,
      goalMode: false,
      latestTurnContext: null,
      memoryEvidenceCount: 0,
      toolTraceCount: 0,
      executionTaskCount: 0,
      workerThreads: [],
      workerThreadCount: 0,
      workerThreadMessageCount: 0,
    },
    lastContextUsageEstimate: createUsageEstimate(),
    contextView: createContextView(),
    contextViews: [createContextView()],
    retrievalIndexDiagnostics: createRetrievalDiagnostics(),
    activeContextGovernanceReport: createGovernanceReport(),
    debugTraces: {
      network: [
        {
          id: 'network-1',
          sessionId: 'session-debug',
          method: 'POST',
          url: 'https://gateway.example.test/v1/chat',
          pathname: '/v1/chat',
          searchParams: {},
          status: 200,
          statusText: 'OK',
          durationMs: 10,
          startedAt: now,
          finishedAt: now + 10,
          timestamp: now,
          error: null,
          requestHeaders: {},
          requestBody: null,
          requestBodyTruncated: false,
          responseHeaders: {},
          responseBody: null,
          responseBodyTruncated: false,
          responseContentType: null,
          responseSizeBytes: null,
        },
      ],
      ipc: [
        {
          id: 'ipc-1',
          channel: 'chat:send',
          sessionId: 'session-debug',
          startedAt: now,
          finishedAt: now + 1,
          durationMs: 1,
          ok: true,
        },
      ],
    },
    memoryDiagnostics: null,
    consoleEntries: [],
    logRecords: [],
  })

  const serialized = JSON.stringify(pkg)

  assert.equal(pkg.schemaVersion, 2)
  assert.equal(pkg.kind, 'velaros-debug-export')
  assert.equal(pkg.session.id, 'session-debug')
  assert.equal(pkg.summary.context.turnContextCount, 1)
  assert.equal(pkg.summary.context.rawProviderTurnCount, 1)
  assert.equal(pkg.providerTurns.length, 1)
  assert.equal(pkg.providerTurns[0]?.id, 'turn-secret')
  assert.equal(pkg.providerTurns[0]?.turn, 4)
  assert.equal(pkg.providerTurns[0]?.rawRequest.stableCutoff, 0)
  assert.equal(pkg.providerTurns[0]?.rawRequest.clientRequest?.[0]?.role, 'user')
  assert.match(JSON.stringify(pkg.providerTurns[0]?.rawRequest), /raw request payload visible/u)
  assert.match(JSON.stringify(pkg.providerTurns[0]?.rawResponse), /raw response payload visible/u)
  assert.equal(pkg.context.contextViews.length, 1)
  assert.equal(
    (pkg.context.retrievalIndexDiagnostics as ReturnType<typeof createRetrievalDiagnostics>).recentQueries.length,
    3
  )
  assert.doesNotMatch(serialized, /sk-very-secret/u)
  assert.doesNotMatch(serialized, /correct-horse-battery-staple/u)
  assert.doesNotMatch(serialized, /ghp_secret1234567890/u)
  assert.match(serialized, /\[REDACTED_SECRET\]/u)
})

test('structured debug download package records workspace context trace scope', () => {
  const pkg = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: 'session-debug',
    workspaceContextId: 'ctx-alpha',
    activeModule: 'network',
    snapshot: {
      turnContexts: [],
      trace: [],
      executionGraph: null,
      runtime: {
        status: 'idle',
      } as any,
      isStreaming: false,
      goalMode: false,
      latestTurnContext: null,
      memoryEvidenceCount: 0,
      toolTraceCount: 0,
      executionTaskCount: 0,
      workerThreads: [],
      workerThreadCount: 0,
      workerThreadMessageCount: 0,
    },
    debugTraces: {
      network: [
        {
          id: 'network-ctx',
          sessionId: 'session-debug',
          workspaceContextId: 'ctx-alpha',
          method: 'POST',
          url: 'https://gateway.example.test/v1/chat',
          pathname: '/v1/chat',
          searchParams: {},
          status: 200,
          statusText: 'OK',
          durationMs: 10,
          startedAt: now,
          finishedAt: now + 10,
          timestamp: now,
          error: null,
          requestHeaders: {},
          requestBody: null,
          requestBodyTruncated: false,
          responseHeaders: {},
          responseBody: null,
          responseBodyTruncated: false,
          responseContentType: null,
          responseSizeBytes: null,
        },
      ],
      ipc: [
        {
          id: 'ipc-ctx',
          channel: 'chat:send',
          sessionId: 'session-debug',
          workspaceContextId: 'ctx-alpha',
          startedAt: now,
          finishedAt: now + 1,
          durationMs: 1,
          ok: true,
        },
      ],
    },
    memoryDiagnostics: null,
    consoleEntries: [],
    logRecords: [],
  } as any)

  assert.equal(pkg.session.workspaceContextId, 'ctx-alpha')
  assert.equal(pkg.runScope.identity.workspaceContextId, 'ctx-alpha')
  assert.deepEqual(pkg.runScope.traceEvidence.workspaceContextIds.network, ['ctx-alpha'])
  assert.deepEqual(pkg.runScope.traceEvidence.workspaceContextIds.ipc, ['ctx-alpha'])
  assert.equal(pkg.runScope.traceEvidence.workspaceContextScope.allNetworkEventsScoped, true)
  assert.equal(pkg.runScope.traceEvidence.workspaceContextScope.allIpcEventsScoped, true)
})

test('structured debug download package filters trace entries to the requested workspace context', () => {
  const pkg = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: 'session-debug',
    workspaceContextId: 'ctx-alpha',
    activeModule: 'network',
    snapshot: {
      turnContexts: [],
      trace: [],
      executionGraph: null,
      runtime: {
        status: 'idle',
      } as any,
      isStreaming: false,
      goalMode: false,
      latestTurnContext: null,
      memoryEvidenceCount: 0,
      toolTraceCount: 0,
      executionTaskCount: 0,
      workerThreads: [],
      workerThreadCount: 0,
      workerThreadMessageCount: 0,
    },
    debugTraces: {
      network: [
        {
          id: 'network-alpha',
          sessionId: 'session-debug',
          workspaceContextId: 'ctx-alpha',
          method: 'POST',
          url: 'https://gateway.example.test/v1/chat',
          pathname: '/v1/chat',
          searchParams: {},
          status: 200,
          statusText: 'OK',
          durationMs: 10,
          startedAt: now,
          finishedAt: now + 10,
          timestamp: now,
          error: null,
          requestHeaders: {},
          requestBody: 'alpha request',
          requestBodyTruncated: false,
          responseHeaders: {},
          responseBody: 'alpha response',
          responseBodyTruncated: false,
          responseContentType: null,
          responseSizeBytes: null,
        },
        {
          id: 'network-beta',
          sessionId: 'session-debug',
          workspaceContextId: 'ctx-beta',
          method: 'POST',
          url: 'https://gateway.example.test/v1/chat',
          pathname: '/v1/chat',
          searchParams: {},
          status: 500,
          statusText: 'Error',
          durationMs: 20,
          startedAt: now,
          finishedAt: now + 20,
          timestamp: now,
          error: 'beta network leak',
          requestHeaders: {},
          requestBody: 'beta request',
          requestBodyTruncated: false,
          responseHeaders: {},
          responseBody: 'beta response',
          responseBodyTruncated: false,
          responseContentType: null,
          responseSizeBytes: null,
        },
      ],
      ipc: [
        {
          id: 'ipc-alpha',
          channel: 'chat:send',
          sessionId: 'session-debug',
          workspaceContextId: 'ctx-alpha',
          startedAt: now,
          finishedAt: now + 1,
          durationMs: 1,
          ok: true,
        },
        {
          id: 'ipc-beta',
          channel: 'chat:send',
          sessionId: 'session-debug',
          workspaceContextId: 'ctx-beta',
          startedAt: now,
          finishedAt: now + 2,
          durationMs: 2,
          ok: false,
          error: 'beta ipc leak',
        },
      ],
    },
    memoryDiagnostics: null,
    consoleEntries: [],
    logRecords: [],
  } as any)

  assert.equal(pkg.summary.observability.networkEventCount, 1)
  assert.equal(pkg.summary.observability.ipcEventCount, 1)
  assert.deepEqual(pkg.runScope.traceEvidence.workspaceContextIds.network, ['ctx-alpha'])
  assert.deepEqual(pkg.runScope.traceEvidence.workspaceContextIds.ipc, ['ctx-alpha'])
  assert.equal(
    (pkg.observability.network as Array<{ id: string }>)[0]?.id,
    'network-alpha'
  )
  assert.equal((pkg.observability.ipc as Array<{ id: string }>)[0]?.id, 'ipc-alpha')
  assert.doesNotMatch(JSON.stringify(pkg), /beta (network|ipc) leak/u)
})

test('structured debug download package exposes provider request tools separately from planner allowed tools', () => {
  const pkg = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: 'session-debug',
    activeModule: 'context',
    snapshot: {
      turnContexts: [
        {
          id: 'turn-provider-tools',
          timestamp: now,
          turn: 7,
          roleId: 'coder',
          roleLabel: 'Coder',
          roleDescription: '',
          workflowType: 'coding-task',
          roleExpectedOutput: 'implementation',
          roleSkillMarkdown: '',
          roleRouteNote: '',
          roleRuntimeModel: {
            provider: 'airjelly',
            model: 'pro',
            providerModel: 'anthropic/claude-sonnet-4-5',
            contextWindow: 200_000,
            resolutionSource: 'chat-config',
            resolutionTrace: [
              {
                provider: 'airjelly',
                model: 'pro',
                providerModel: 'anthropic/claude-sonnet-4-5',
                status: 'selected',
              },
            ],
          },
          systemPrompt: 'system',
          devEnvironmentContext: null,
          stableCutoff: 0,
          promptSegments: [],
          skippedPromptSegments: [],
          recalledMemories: [],
          messages: [],
          allowedTools: ['ws_read'],
          enabledToolCategories: [],
          toolSchemaTelemetry: {
            baselineToolCount: 2,
            currentToolCount: 1,
            baselineSerializedChars: 300,
            currentSerializedChars: 100,
            savedChars: 200,
            savedPercent: 66.67,
            currentProfile: 'balanced',
            currentMaxToolCount: 96,
            currentToolSchemaBudgetChars: 240_000,
            currentToolSchemaBudgetUsedPercent: 0.04,
            droppedTools: ['recall_context'],
          },
          clientRequest: null,
          assistantResponse: {
            request: {
              availableToolNames: ['recall_context', 'ws_read'],
              toolChoiceName: null,
              requestFingerprint: {
                id: 'fingerprint-tools',
                toolSurfaceHash: 'tool-surface-hash',
                toolSchemaCharsTotal: 300,
                availableToolNames: ['recall_context', 'ws_read'],
              },
              toolSchemaChars: {
                ws_read: 100,
                recall_context: 200,
              },
            },
            tools: [],
          },
        },
      ] as any,
      trace: [
        {
          id: 'trace-session',
          kind: 'tool-start',
          timestamp: now,
          sessionId: 'session-debug',
        },
      ] as any,
      executionGraph: null,
      runtime: {} as any,
      isStreaming: false,
      goalMode: false,
      latestTurnContext: null,
      memoryEvidenceCount: 0,
      toolTraceCount: 0,
      executionTaskCount: 0,
      workerThreads: [],
      workerThreadCount: 0,
      workerThreadMessageCount: 0,
    },
    debugTraces: {
      network: [
        {
          id: 'network-1',
          sessionId: 'session-debug',
          method: 'POST',
          url: 'https://gateway.example.test/v1/chat',
          pathname: '/v1/chat',
          searchParams: {},
          status: 200,
          statusText: 'OK',
          durationMs: 10,
          startedAt: now,
          finishedAt: now + 10,
          timestamp: now,
          error: null,
          requestHeaders: {},
          requestBody: null,
          requestBodyTruncated: false,
          responseHeaders: {},
          responseBody: null,
          responseBodyTruncated: false,
          responseContentType: null,
          responseSizeBytes: null,
        },
      ],
      ipc: [
        {
          id: 'ipc-1',
          channel: 'chat:send',
          sessionId: 'session-debug',
          startedAt: now,
          finishedAt: now + 1,
          durationMs: 1,
          ok: true,
        },
      ],
    },
    consoleEntries: [],
    logRecords: [],
  })

  assert.deepEqual(pkg.providerTurns[0]?.rawRequest.allowedTools, ['ws_read'])
  assert.deepEqual(pkg.providerTurns[0]?.rawRequest.providerRequest?.availableToolNames, [
    'recall_context',
    'ws_read',
  ])
  assert.deepEqual(pkg.providerTurns[0]?.model, {
    provider: 'airjelly',
    model: 'pro',
    providerModel: 'anthropic/claude-sonnet-4-5',
    effectiveModel: 'anthropic/claude-sonnet-4-5',
    contextWindow: 200_000,
    resolutionSource: 'chat-config',
    fallbackReason: null,
    resolutionTrace: [
      {
        provider: 'airjelly',
        model: 'pro',
        providerModel: 'anthropic/claude-sonnet-4-5',
        status: 'selected',
      },
    ],
  })
  assert.deepEqual(pkg.runScope, {
    identity: {
      sessionId: 'session-debug',
      workspaceContextId: null,
    },
    provider: {
      turnIds: ['turn-provider-tools'],
      latestTurnId: 'turn-provider-tools',
      turnCount: 1,
    },
    workers: {
      threadIds: [],
      threadCount: 0,
      messageCount: 0,
    },
    traceEvidence: {
      counts: {
        trace: 1,
        network: 1,
        ipc: 1,
      },
      sessionIds: {
        trace: ['session-debug'],
        network: ['session-debug'],
        ipc: ['session-debug'],
      },
      workspaceContextIds: {
        network: [],
        ipc: [],
      },
      sessionScope: {
        allNetworkEventsScoped: true,
        allIpcEventsScoped: true,
      },
      workspaceContextScope: {
        allNetworkEventsScoped: true,
        allIpcEventsScoped: true,
      },
    },
  })
  assert.deepEqual(pkg.providerTurns[0]?.tooling.effectiveTools, ['recall_context', 'ws_read'])
  assert.deepEqual(pkg.providerTurns[0]?.tooling.allowedTools, ['ws_read'])
  assert.deepEqual(pkg.providerTurns[0]?.tooling.extraProviderTools, ['recall_context'])
  assert.deepEqual(pkg.providerTurns[0]?.tooling.missingProviderTools, [])
  assert.deepEqual(pkg.providerTurns[0]?.tooling.toolSchemas, [
    {
      name: 'recall_context',
      schemaChars: 200,
      schemaHash: null,
      toolSurfaceHash: 'tool-surface-hash',
    },
    {
      name: 'ws_read',
      schemaChars: 100,
      schemaHash: null,
      toolSurfaceHash: 'tool-surface-hash',
    },
  ])
})

test('structured debug download package does not infer provider effective tools from planner allowlist', () => {
  const pkg = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: 'session-debug',
    activeModule: 'context',
    snapshot: {
      turnContexts: [
        {
          id: 'turn-without-provider-request',
          timestamp: now,
          turn: 1,
          roleId: 'coder',
          roleLabel: 'Coder',
          roleDescription: '',
          workflowType: 'coding-task',
          roleExpectedOutput: 'implementation',
          roleSkillMarkdown: '',
          roleRouteNote: '',
          roleRuntimeModel: {
            provider: 'airjelly',
            model: 'auto',
            contextWindow: 200_000,
            resolutionSource: 'chat-config',
            resolutionTrace: [],
          },
          systemPrompt: 'system',
          devEnvironmentContext: null,
          stableCutoff: 0,
          promptSegments: [],
          skippedPromptSegments: [],
          recalledMemories: [],
          messages: [],
          allowedTools: ['tool_map', 'update_plan'],
          enabledToolCategories: [],
          clientRequest: null,
          assistantResponse: [],
        },
      ] as any,
      trace: [],
      executionGraph: null,
      runtime: {} as any,
      isStreaming: false,
      goalMode: false,
      latestTurnContext: null,
      memoryEvidenceCount: 0,
      toolTraceCount: 0,
      executionTaskCount: 0,
      workerThreads: [],
      workerThreadCount: 0,
      workerThreadMessageCount: 0,
    },
    debugTraces: {
      network: [],
      ipc: [],
    },
    consoleEntries: [],
    logRecords: [],
  })

  assert.equal(pkg.providerTurns[0]?.rawRequest.providerRequest, null)
  assert.equal(pkg.providerTurns[0]?.tooling.hasProviderRequest, false)
  assert.deepEqual(pkg.providerTurns[0]?.tooling.allowedTools, ['tool_map', 'update_plan'])
  assert.deepEqual(pkg.providerTurns[0]?.tooling.effectiveTools, [])
  assert.deepEqual(pkg.providerTurns[0]?.tooling.extraProviderTools, [])
  assert.deepEqual(pkg.providerTurns[0]?.tooling.missingProviderTools, [])
  assert.deepEqual(pkg.providerTurns[0]?.tooling.toolSchemas, [])
})

test('structured debug download package includes sub-agent worker thread process', () => {
  const pkg = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: 'session-debug',
    activeModule: 'runtime',
    snapshot: {
      turnContexts: [],
      trace: [],
      executionGraph: null,
      runtime: {} as any,
      isStreaming: false,
      goalMode: false,
      latestTurnContext: null,
      memoryEvidenceCount: 0,
      toolTraceCount: 0,
      executionTaskCount: 0,
      workerThreadCount: 2,
      workerThreadMessageCount: 1,
      workerThreads: [
        {
          threadId: 'worker-1',
          taskId: 'task-1',
          nodeId: 'node-1',
          title: 'Audit tool chain',
          agentName: 'Scout',
          roleId: 'researcher',
          phase: 'discovery',
          status: 'failed',
          workspaceTarget: null,
          dag: null,
          subagentType: 'explore',
          mode: 'sync',
          model: 'anthropic/claude-sonnet-4-5',
          startedAt: now,
          updatedAt: now + 42_000,
          input: 'Find evidence with token=ghp_secret1234567890',
          output: 'partial evidence',
          summary: 'Found one issue',
          error: 'Tool failed with api_key=sk-very-secret',
          messages: [
            {
              id: 'worker-message-1',
              role: 'assistant',
              createdAt: now,
              updatedAt: now,
              blocks: [
                {
                  type: 'tool-call',
                  toolCallId: 'worker-tool-1',
                  toolName: 'grep',
                  args: { query: 'serializeToolResultForModel' },
                  result: 'match in sanitize.ts',
                },
              ],
            },
          ],
        },
        {
          threadId: 'worker-2',
          taskId: null,
          nodeId: null,
          title: 'Read constants',
          agentName: 'Beacon',
          roleId: 'researcher',
          phase: null,
          status: 'running',
          workspaceTarget: null,
          dag: null,
          subagentType: 'explore',
          mode: 'async',
          model: 'anthropic/claude-sonnet-4-5',
          startedAt: now + 10,
          updatedAt: now + 20,
          input: 'Read file',
          output: null,
          summary: null,
          error: null,
          messages: [],
        },
      ],
    } as any,
    debugTraces: {
      network: [],
      ipc: [],
    },
    consoleEntries: [],
    logRecords: [],
  })

  assert.equal(pkg.summary.observability.workerThreadCount, 2)
  assert.equal(pkg.summary.observability.failedWorkerThreadCount, 1)
  assert.equal(pkg.summary.observability.runningWorkerThreadCount, 1)
  assert.equal(pkg.summary.observability.workerThreadMessageCount, 1)
  assert.deepEqual(pkg.runScope.workers.threadIds, ['worker-1', 'worker-2'])
  assert.equal(pkg.runScope.workers.threadCount, 2)
  assert.equal(pkg.subAgents.workerThreads.length, 2)
  assert.equal(pkg.subAgents.workerThreads[0]?.threadId, 'worker-1')
  const workerBlock = pkg.subAgents.workerThreads[0]?.messages[0]?.blocks[0]
  assert.equal(workerBlock?.type, 'tool-call')
  assert.equal(workerBlock?.type === 'tool-call' ? workerBlock.toolName : null, 'grep')

  const serialized = JSON.stringify(pkg)
  assert.doesNotMatch(serialized, /ghp_secret1234567890/u)
  assert.doesNotMatch(serialized, /sk-very-secret/u)
  assert.match(serialized, /\[REDACTED_SECRET\]/u)
})

test('structured debug download package filters worker threads to the requested workspace context', () => {
  const pkg = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: 'session-debug',
    workspaceContextId: 'ctx-alpha',
    activeModule: 'runtime',
    snapshot: {
      turnContexts: [],
      trace: [],
      executionGraph: null,
      runtime: {} as any,
      isStreaming: false,
      goalMode: false,
      latestTurnContext: null,
      memoryEvidenceCount: 0,
      toolTraceCount: 0,
      executionTaskCount: 0,
      workerThreadCount: 2,
      workerThreadMessageCount: 2,
      workerThreads: [
        {
          workspaceContextId: 'ctx-alpha',
          threadId: 'worker-alpha',
          taskId: null,
          nodeId: null,
          title: 'Alpha worker',
          agentName: 'Scout',
          roleId: null,
          phase: null,
          status: 'completed',
          workspaceTarget: null,
          dag: null,
          subagentType: 'explore',
          mode: 'sync',
          model: null,
          startedAt: now,
          updatedAt: now + 1,
          input: null,
          output: 'alpha detail',
          summary: null,
          error: null,
          messages: [
            {
              id: 'alpha-message',
              role: 'assistant',
              blocks: [{ type: 'text', text: 'alpha' }],
              timestamp: now,
            },
          ],
        },
        {
          workspaceContextId: 'ctx-beta',
          threadId: 'worker-beta',
          taskId: null,
          nodeId: null,
          title: 'Beta worker',
          agentName: 'Scout',
          roleId: null,
          phase: null,
          status: 'failed',
          workspaceTarget: null,
          dag: null,
          subagentType: 'explore',
          mode: 'sync',
          model: null,
          startedAt: now,
          updatedAt: now + 2,
          input: null,
          output: 'beta detail',
          summary: null,
          error: 'beta failure',
          messages: [
            {
              id: 'beta-message',
              role: 'assistant',
              blocks: [{ type: 'text', text: 'beta' }],
              timestamp: now,
            },
          ],
        },
      ],
    } as any,
    debugTraces: {
      network: [],
      ipc: [],
    },
    consoleEntries: [],
    logRecords: [],
  })

  assert.deepEqual(pkg.runScope.workers.threadIds, ['worker-alpha'])
  assert.equal(pkg.summary.observability.workerThreadCount, 1)
  assert.equal(pkg.summary.observability.failedWorkerThreadCount, 0)
  assert.equal(pkg.summary.observability.workerThreadMessageCount, 1)
  assert.deepEqual(
    pkg.subAgents.workerThreads.map((thread) => thread.threadId),
    ['worker-alpha']
  )
  assert.doesNotMatch(JSON.stringify(pkg), /beta detail/u)
})

test('structured debug download package derives agent execution diagnostics', () => {
  const pkg = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: 'session-debug',
    activeModule: 'runtime',
    snapshot: {
      turnContexts: [
        {
          id: 'turn-diagnostics',
          timestamp: now,
          turn: 3,
          roleId: 'coder',
          roleLabel: 'Coder',
          roleDescription: '',
          workflowType: 'coding-task',
          roleExpectedOutput: 'implementation',
          roleSkillMarkdown: '',
          roleRouteNote: '',
          roleRuntimeModel: {
            provider: 'airjelly',
            model: 'auto',
            contextWindow: 200_000,
            resolutionSource: 'chat-config',
            resolutionTrace: [],
          },
          systemPrompt: 'system',
          devEnvironmentContext: null,
          stableCutoff: 0,
          promptSegments: [],
          skippedPromptSegments: [],
          recalledMemories: [],
          messages: [],
          allowedTools: ['tool_map', 'dispatch_agent'],
          enabledToolCategories: [],
          runProfileTelemetry: {
            droppedTools: ['recall_context'],
          },
          clientRequest: null,
          assistantResponse: [
            {
              type: 'tool-call',
              toolCallId: 'tool-dropped',
              toolName: 'recall_context',
              input: {},
            },
            {
              type: 'tool-call',
              toolCallId: 'tool-dispatch-sync',
              toolName: 'dispatch_agent',
              input: {
                mode: 'sync',
                prompt: 'search evidence',
              },
            },
          ],
        },
      ] as any,
      trace: [
        {
          id: 'trace-start-dispatch',
          kind: 'tool-start',
          timestamp: now,
          toolCallId: 'tool-dispatch-sync',
          toolName: 'dispatch_agent',
        },
        {
          id: 'trace-finish-dispatch',
          kind: 'tool-finish',
          timestamp: now + 45_000,
          toolCallId: 'tool-dispatch-sync',
          toolName: 'dispatch_agent',
        },
        {
          id: 'trace-start-dropped',
          kind: 'tool-start',
          timestamp: now + 1,
          toolCallId: 'tool-dropped',
          toolName: 'recall_context',
        },
        {
          id: 'trace-finish-dropped',
          kind: 'tool-finish',
          timestamp: now + 2,
          toolCallId: 'tool-dropped',
          toolName: 'recall_context',
          error: 'No such tool: recall_context',
        },
      ] as any,
      executionGraph: null,
      runtime: {} as any,
      isStreaming: false,
      goalMode: false,
      latestTurnContext: null,
      memoryEvidenceCount: 0,
      toolTraceCount: 4,
      executionTaskCount: 0,
      workerThreads: [],
    } as any,
    debugTraces: {
      network: [],
      ipc: [],
    },
    consoleEntries: [],
    logRecords: [],
  })

  assert.deepEqual(pkg.diagnostics.agent.providerRequestMissingTurnIds, ['turn-diagnostics'])
  assert.deepEqual(pkg.diagnostics.agent.providerModelMissingTurnIds, ['turn-diagnostics'])
  assert.deepEqual(pkg.diagnostics.agent.responseToolCallsOutsideAllowed, [
    {
      turn: 3,
      providerTurnId: 'turn-diagnostics',
      toolCallId: 'tool-dropped',
      toolName: 'recall_context',
    },
  ])
  assert.deepEqual(pkg.diagnostics.agent.responseToolCallsInDroppedTools, [
    {
      turn: 3,
      providerTurnId: 'turn-diagnostics',
      toolCallId: 'tool-dropped',
      toolName: 'recall_context',
    },
  ])
  assert.deepEqual(pkg.diagnostics.agent.syncDispatchCalls, [
    {
      turn: 3,
      providerTurnId: 'turn-diagnostics',
      toolCallId: 'tool-dispatch-sync',
      toolName: 'dispatch_agent',
    },
  ])
  assert.deepEqual(pkg.diagnostics.agent.longRunningToolCalls, [
    {
      toolCallId: 'tool-dispatch-sync',
      toolName: 'dispatch_agent',
      durationMs: 45_000,
      error: null,
    },
  ])
  assert.deepEqual(pkg.diagnostics.agent.failedToolCalls, [
    {
      toolCallId: 'tool-dropped',
      toolName: 'recall_context',
      durationMs: 1,
      error: 'No such tool: recall_context',
    },
  ])
})
