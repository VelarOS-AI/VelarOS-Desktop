/**
 * @test-meta
 * title: HTML Artifact repair bridge scheduler
 * summary: renderer · Runtime artifact errors are converted into one idle-only repair request after streaming closes.
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import {
  commitHtmlArtifactRepairDispatch,
  createHtmlArtifactRepairSchedulerState,
  enqueueHtmlArtifactProtocolDiagnostics,
  enqueueHtmlArtifactRepairError,
  type HtmlArtifactRepairSchedulerLimits,
  resolveNextHtmlArtifactRepair,
  selectRecentHtmlArtifactDiagnosticMessages,
} from '../../../renderer/src/hooks/chat/bridges/htmlArtifactRepairBridge.pure'

function createArtifactMessage(isStreaming: boolean): ChatMessage {
  return {
    id: 'assistant-1',
    role: 'assistant',
    timestamp: 1,
    blocks: [
      {
        type: 'html-artifact',
        artifactId: 'chart',
        title: 'Chart',
        html: '<main id="chart"></main>',
        protocolText:
          '<artifact id="chart" title="Chart"><patch type="replace"><main id="chart"></main></patch><patch type="script" id="boot">missing()</patch></artifact>',
        isStreaming,
      },
    ],
  }
}

test('does not create repair requests while a run or artifact stream is active', () => {
  const queued = enqueueHtmlArtifactRepairError(createHtmlArtifactRepairSchedulerState(), {
    artifactId: 'chart',
    title: 'Chart',
    protocolText: '<artifact id="chart"></artifact>',
    message: 'missing is not defined',
    phase: 'script',
    patchType: 'script',
    patchId: 'boot',
  })

  const busy = resolveNextHtmlArtifactRepair(queued, {
    isStreaming: true,
    messages: [createArtifactMessage(false)],
    runtimeStatus: 'running',
  })
  assert.equal(busy.request, null)
  assert.equal(busy.state.pending.length, 1)

  const artifactStillStreaming = resolveNextHtmlArtifactRepair(queued, {
    isStreaming: false,
    messages: [createArtifactMessage(true)],
    runtimeStatus: 'idle',
  })
  assert.equal(artifactStillStreaming.request, null)
  assert.equal(artifactStillStreaming.state.pending.length, 1)
})

test('creates one repair request after the artifact stream closes and dedupes repeats', () => {
  const first = enqueueHtmlArtifactRepairError(createHtmlArtifactRepairSchedulerState(), {
    artifactId: 'chart',
    title: 'Chart',
    protocolText:
      '<artifact id="chart" title="Chart"><patch type="script" id="boot">missing()</patch></artifact>',
    message: 'missing is not defined',
    phase: 'script',
    patchType: 'script',
    patchId: 'boot',
  })
  const deduped = enqueueHtmlArtifactRepairError(first, {
    artifactId: 'chart',
    title: 'Chart',
    protocolText:
      '<artifact id="chart" title="Chart"><patch type="script" id="boot">missing()</patch></artifact>',
    message: 'missing is not defined',
    phase: 'script',
    patchType: 'script',
    patchId: 'boot',
  })

  assert.equal(deduped.pending.length, 1)

  const resolved = resolveNextHtmlArtifactRepair(deduped, {
    isStreaming: false,
    messages: [createArtifactMessage(false)],
    runtimeStatus: 'idle',
  })

  assert.ok(resolved.request)
  assert.equal(resolved.request.artifactId, 'chart')
  assert.match(resolved.request.prompt, /不要调用工具/u)
  assert.match(resolved.request.prompt, /missing is not defined/u)
  assert.equal(resolved.state.pending.length, 0)
  assert.equal(resolved.state.dispatchedKeys.length, 1)

  const repeated = enqueueHtmlArtifactRepairError(resolved.state, {
    artifactId: 'chart',
    title: 'Chart',
    protocolText:
      '<artifact id="chart" title="Chart"><patch type="script" id="boot">missing()</patch></artifact>',
    message: 'missing is not defined',
    phase: 'script',
    patchType: 'script',
    patchId: 'boot',
  })

  assert.equal(repeated.pending.length, 0)
})

test('does not dispatch another repair while the same artifact is already in flight', () => {
  const queued = enqueueHtmlArtifactRepairError(createHtmlArtifactRepairSchedulerState(), {
    artifactId: 'chart',
    title: 'Chart',
    protocolText:
      '<artifact id="chart" title="Chart"><patch type="script" id="boot">missing()</patch></artifact>',
    message: 'missing is not defined',
    phase: 'script',
    patchType: 'script',
    patchId: 'boot',
  })
  const resolved = resolveNextHtmlArtifactRepair(queued, {
    inFlightArtifactIds: ['chart'],
    isStreaming: false,
    messages: [createArtifactMessage(false)],
    runtimeStatus: 'idle',
  })

  assert.equal(resolved.request, null)
  assert.equal(resolved.state.pending.length, 1)
  assert.equal(resolved.state.dispatchedArtifactCounts.chart, undefined)
})

test('serializes repair dispatches even when a different artifact is in flight', () => {
  const message: ChatMessage = {
    id: 'assistant-2',
    role: 'assistant',
    timestamp: 2,
    blocks: [
      {
        type: 'html-artifact',
        artifactId: 'other',
        title: 'Other',
        html: '<main id="other"></main>',
        protocolText: '<artifact id="other" title="Other"><patch type="replace"><main id="other"></main></patch></artifact>',
        isStreaming: false,
      },
    ],
  }
  const queued = enqueueHtmlArtifactRepairError(createHtmlArtifactRepairSchedulerState(), {
    artifactId: 'other',
    title: 'Other',
    protocolText: '<artifact id="other"><patch type="script" id="boot">missing()</patch></artifact>',
    message: 'missing is not defined',
    phase: 'script',
    patchType: 'script',
    patchId: 'boot',
  })
  const resolved = resolveNextHtmlArtifactRepair(queued, {
    inFlightArtifactIds: ['chart'],
    isStreaming: false,
    messages: [message],
    runtimeStatus: 'idle',
  })

  assert.equal(resolved.request, null)
  assert.equal(resolved.state.pending.length, 1)
})

test('bounds pending repair errors and stored event protocol text', () => {
  const maxProtocolTextLength = 32
  const limits: HtmlArtifactRepairSchedulerLimits = {
    maxPendingErrors: 2,
    maxProtocolTextLength,
  }
  let state = createHtmlArtifactRepairSchedulerState()

  state = enqueueHtmlArtifactRepairError(
    state,
    {
      artifactId: 'one',
      title: 'One',
      protocolText: `<artifact id="one">${'x'.repeat(100)}</artifact>`,
      message: 'first',
    },
    limits
  )
  state = enqueueHtmlArtifactRepairError(
    state,
    {
      artifactId: 'two',
      title: 'Two',
      protocolText: '<artifact id="two"></artifact>',
      message: 'second',
    },
    limits
  )
  state = enqueueHtmlArtifactRepairError(
    state,
    {
      artifactId: 'three',
      title: 'Three',
      protocolText: '<artifact id="three"></artifact>',
      message: 'third',
    },
    limits
  )

  assert.deepEqual(
    state.pending.map((entry) => entry.artifactId),
    ['two', 'three']
  )
  assert.ok(state.pending.every((entry) => entry.protocolText.length <= maxProtocolTextLength))
})

test('bounds runtime error text and metadata before queuing repair work', () => {
  const limits: HtmlArtifactRepairSchedulerLimits = {
    maxErrorMessageLength: 24,
    maxMetadataLength: 12,
    maxProtocolTextLength: 48,
    maxTitleLength: 16,
  }
  const state = enqueueHtmlArtifactRepairError(
    createHtmlArtifactRepairSchedulerState(),
    {
      artifactId: 'chart',
      title: 'Very long chart title that should be clipped',
      protocolText: `<artifact id="chart">${'x'.repeat(100)}</artifact>`,
      message: 'runtime failed '.repeat(20),
      phase: 'script\nmalformed' as any,
      patchType: 'script\nmalformed' as any,
      patchId: 'boot-script-id-that-is-too-long',
    },
    limits
  )
  const entry = state.pending[0]

  assert.ok(entry)
  assert.ok(entry.message.length <= 24)
  assert.ok(entry.title.length <= 16)
  assert.ok((entry.patchId ?? '').length <= 12)
  assert.equal(entry.phase, undefined)
  assert.equal(entry.patchType, undefined)
  assert.ok(entry.key.length < 128)
})

test('keeps parser diagnostics as protocol-phase repair errors', () => {
  const state = enqueueHtmlArtifactRepairError(createHtmlArtifactRepairSchedulerState(), {
    artifactId: 'chart',
    title: 'Chart',
    protocolText:
      '<artifact id="chart" title="Chart"><patch type="script" id="boot" encoding="base64">@@@</patch></artifact>',
    message: 'Invalid base64 patch payload',
    phase: 'protocol',
    patchType: 'script',
    patchId: 'boot',
  })
  const entry = state.pending[0]

  assert.equal(entry?.phase, 'protocol')
  assert.equal(entry?.patchType, 'script')

  const resolved = resolveNextHtmlArtifactRepair(state, {
    isStreaming: false,
    messages: [createArtifactMessage(false)],
    runtimeStatus: 'idle',
  })

  assert.match(resolved.request?.prompt ?? '', /phase=protocol/u)
  assert.match(resolved.request?.prompt ?? '', /Invalid base64 patch payload/u)
})

test('queues stored protocol diagnostics from artifact blocks for repair', () => {
  const message = createArtifactMessage(false)
  const block = message.blocks[0]
  assert.equal(block?.type, 'html-artifact')
  if (block?.type !== 'html-artifact') return

  block.protocolDiagnostics = [
    {
      code: 'invalid-base64',
      message: 'Invalid base64 patch payload',
      phase: 'protocol',
      patchType: 'script',
      patchId: 'boot',
      createdAt: 1,
    },
  ]
  const state = enqueueHtmlArtifactProtocolDiagnostics(
    createHtmlArtifactRepairSchedulerState(),
    [message]
  )
  const entry = state.pending[0]

  assert.equal(entry?.artifactId, 'chart')
  assert.equal(entry?.phase, 'protocol')
  assert.equal(entry?.patchType, 'script')
  assert.equal(entry?.patchId, 'boot')

  const resolved = resolveNextHtmlArtifactRepair(state, {
    isStreaming: false,
    messages: [message],
    runtimeStatus: 'idle',
  })

  assert.match(resolved.request?.prompt ?? '', /Invalid base64 patch payload/u)
  assert.match(resolved.request?.prompt ?? '', /phase=protocol/u)
})

test('selects only the latest assistant message for protocol diagnostic scans', () => {
  const oldMessage = createArtifactMessage(false)
  const userMessage: ChatMessage = {
    id: 'user-1',
    role: 'user',
    timestamp: 2,
    blocks: [{ type: 'text', text: 'next request' }],
  }
  const latestMessage: ChatMessage = {
    ...createArtifactMessage(false),
    id: 'assistant-2',
    timestamp: 3,
  }

  assert.deepEqual(
    selectRecentHtmlArtifactDiagnosticMessages([oldMessage, userMessage, latestMessage]).map(
      (message) => message.id
    ),
    ['assistant-2']
  )
  assert.deepEqual(
    selectRecentHtmlArtifactDiagnosticMessages([oldMessage, userMessage]).map(
      (message) => message.id
    ),
    []
  )
})

test('drops further repair errors after the per-artifact dispatch limit', () => {
  const limits: HtmlArtifactRepairSchedulerLimits = {
    maxDispatchesPerArtifact: 1,
  }
  const firstQueued = enqueueHtmlArtifactRepairError(
    createHtmlArtifactRepairSchedulerState(),
    {
      artifactId: 'chart',
      title: 'Chart',
      protocolText: '<artifact id="chart"><patch type="script" id="one">one()</patch></artifact>',
      message: 'one failed',
      patchId: 'one',
      phase: 'script',
      patchType: 'script',
    },
    limits
  )
  const firstResolved = resolveNextHtmlArtifactRepair(
    firstQueued,
    {
      isStreaming: false,
      messages: [createArtifactMessage(false)],
      runtimeStatus: 'idle',
    },
    limits
  )

  assert.ok(firstResolved.request)
  assert.equal(firstResolved.state.dispatchedArtifactCounts.chart, 1)

  const secondQueued = enqueueHtmlArtifactRepairError(
    firstResolved.state,
    {
      artifactId: 'chart',
      title: 'Chart',
      protocolText: '<artifact id="chart"><patch type="script" id="two">two()</patch></artifact>',
      message: 'two failed',
      patchId: 'two',
      phase: 'script',
      patchType: 'script',
    },
    limits
  )

  assert.equal(secondQueued.pending.length, 0)
})

test('commits a successful dispatch against the latest scheduler state', () => {
  const limits: HtmlArtifactRepairSchedulerLimits = {
    maxDispatchesPerArtifact: 1,
  }
  const queued = enqueueHtmlArtifactRepairError(
    createHtmlArtifactRepairSchedulerState(),
    {
      artifactId: 'chart',
      title: 'Chart',
      protocolText: '<artifact id="chart"><patch type="script" id="boot">boot()</patch></artifact>',
      message: 'boot failed',
      patchId: 'boot',
      phase: 'script',
      patchType: 'script',
    },
    limits
  )
  const resolved = resolveNextHtmlArtifactRepair(
    queued,
    {
      isStreaming: false,
      messages: [createArtifactMessage(false)],
      runtimeStatus: 'idle',
    },
    limits
  )
  const committed = commitHtmlArtifactRepairDispatch(queued, resolved)

  assert.equal(committed.pending.length, 0)
  assert.equal(committed.dispatchedArtifactCounts.chart, 1)

  const repeated = enqueueHtmlArtifactRepairError(
    committed,
    {
      artifactId: 'chart',
      title: 'Chart',
      protocolText:
        '<artifact id="chart"><patch type="script" id="again">again()</patch></artifact>',
      message: 'again failed',
      patchId: 'again',
      phase: 'script',
      patchType: 'script',
    },
    limits
  )

  assert.equal(repeated.pending.length, 0)
})
