import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatContextRetrievalService, ContextGovernanceSessionRegistry } from '@velaros-ai/agent'

import { transferHandoffContext } from '../../../../../src/main/chat/ContextHandoffTransfer'
import { ActiveContextStore } from '../../../../../src/main/storage/chat/ActiveContextStore'
import { ChatContextRetrievalIndexFileStore } from '../../../../../src/main/storage/chat/ContextRetrievalIndexStore'
import { ChatPayloadStore } from '../../../../../src/main/storage/chat/PayloadStore'
import { SessionMemoryCaptureStore } from '../../../../../src/mods/memory/main/storage/SessionMemoryCaptureStore'
import { storagePathService } from '../../../../../src/main/storage/core/PathService'

const empty = (sessionId: string) => ({
  sessionId,
  userMessages: {},
  assistantMessages: {},
  toolResults: {},
})

test('handoff restores current constraints, paused sources and locally resolvable evidence after source deletion', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velar-handoff-context-'))
  const previousRoot = Reflect.get(storagePathService, 'resolvedDataRootDir')
  Reflect.set(storagePathService, 'resolvedDataRootDir', root)
  try {
    const activeContext = new ActiveContextStore()
    const payloads = new ChatPayloadStore()
    const preferences = new SessionMemoryCaptureStore(join(root, 'preferences.json'))
    const body = JSON.stringify({ evidence: 'verified result', nested: { value: 42 } })
    await payloads.saveSessionPayloads({
      ...empty('source'),
      toolResults: {
        call_one: {
          serializedResult: body,
          displayResult: { evidence: 'verified result' },
          toolCallId: 'call_one',
          toolName: 'read_file',
        },
      },
    })
    await activeContext.upsert('source', {
      id: 'active-goal',
      kind: 'requirement',
      title: 'Latest goal',
      content: 'Continue the corrected task',
      metadata: {
        goal: true,
        goalStatus: 'active',
        constraints: [],
        steps: [{ step: 'Check result', status: 'in_progress' }],
      },
    })
    await activeContext.upsert('source', {
      id: 'directive-old',
      kind: 'requirement',
      title: 'Old boundary',
      content: 'old',
      metadata: { directive: true },
      status: 'archived',
    })
    await activeContext.upsert('source', {
      id: 'directive-current',
      kind: 'requirement',
      title: 'Current boundary',
      content: 'Stay in this project',
      metadata: { directive: true },
      sourceMessageId: 'message-one',
    })
    preferences.writePreference('source', 'recall', false)
    preferences.write('source', false)
    preferences.setSourcePaused('source', 'workspace.filesystem-touches', true)
    const state = {
      async loadSessionMessages(sessionId: string) {
        return sessionId === 'source'
          ? [
              {
                id: 'message-one',
                role: 'user',
                timestamp: 1,
                blocks: [{ type: 'text', text: 'User correction' }],
              },
            ]
          : []
      },
    }
    const ports = { activeContext, payloads, preferences, state } as Parameters<
      typeof transferHandoffContext
    >[0]
    const result = await transferHandoffContext(ports, 'source', 'target')
    assert.equal(result.hasActiveGoal, true)
    assert.equal(result.artifactCount, 2)
    assert.equal(result.evidenceCount, 2)
    const restoredArtifacts = await new ActiveContextStore().listActive('target', {
      status: 'active',
    })
    assert.ok(!restoredArtifacts.some((item) => item.id === 'directive-old'))
    assert.deepEqual(
      restoredArtifacts.find((item) => item.id === 'active-goal')?.metadata?.constraints,
      []
    )
    assert.deepEqual(
      new SessionMemoryCaptureStore(join(root, 'preferences.json')).readPreferences('target'),
      preferences.readPreferences('source')
    )
    await activeContext.archive('source', { ids: ['directive-current'] })
    await transferHandoffContext(ports, 'source', 'target')
    assert.ok(
      !(await new ActiveContextStore().listActive('target', { status: 'active' })).some(
        (item) => item.id === 'directive-current'
      )
    )
    const indexArtifact = restoredArtifacts.find((item) => item.id === 'task-handoff-evidence')!
    const indexRef = String(indexArtifact.metadata!.indexRef)
    // Source clearing and a subsequent target save must not invalidate copied evidence.
    await payloads.saveSessionPayloads(empty('source'))
    await payloads.saveSessionPayloads(
      {
        ...empty('target'),
        userMessages: {
          continuation: { role: 'user', textBlocks: ['Continue'], toolCalls: [] },
        },
      },
      { preserveContentAddressedToolResults: true }
    )
    const restoredPayloads = new ChatPayloadStore()
    const service = new ChatContextRetrievalService(
      restoredPayloads,
      {
        async loadSessionMessages() {
          return []
        },
        async loadSessionMessage() {
          return null
        },
      },
      new ContextGovernanceSessionRegistry(),
      new ChatContextRetrievalIndexFileStore()
    )
    const index = await restoredPayloads.loadToolPayload('target', indexRef)
    assert.ok(index)
    const entries = JSON.parse(index!.serializedResult).entries as Array<{
      ref: string
      sourceRef: string
    }>
    const toolRef = entries.find((item) => item.sourceRef === 'tool:call_one')!.ref
    const recalled = await service.retrieveContextPayload({
      sessionId: 'target',
      handleId: toolRef,
      maxChars: 4000,
    })
    assert.equal(recalled.found, true)
    assert.ok(JSON.stringify(recalled).includes('verified result'))
    assert.equal(
      (await service.retrieveContextPayload({ sessionId: 'unrelated', handleId: toolRef })).found,
      false
    )
    await payloads.saveSessionPayloads(empty('target'))
    assert.equal(await new ChatPayloadStore().loadToolPayload('target', toolRef), null)
  } finally {
    Reflect.set(storagePathService, 'resolvedDataRootDir', previousRoot)
    await rm(root, { recursive: true, force: true })
  }
})

test('交接等待期间目标任务的独立记忆与来源选择优先，继承其余来源并可重启恢复', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velar-handoff-preference-race-'))
  const previousRoot = Reflect.get(storagePathService, 'resolvedDataRootDir')
  Reflect.set(storagePathService, 'resolvedDataRootDir', root)
  try {
    const activeContext = new ActiveContextStore()
    const payloads = new ChatPayloadStore()
    const preferences = new SessionMemoryCaptureStore(join(root, 'preferences.json'))
    preferences.write('source', true)
    preferences.writePreference('source', 'recall', false)
    preferences.setSourcePaused('source', 'workspace.filesystem-touches', true)
    preferences.setSourcePaused('source', 'browser.current-page', true)
    let entered!: () => void
    let release!: () => void
    const copying = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const mutate = payloads.mutateSessionPayloads.bind(payloads)
    const pending = transferHandoffContext(
      {
        activeContext,
        preferences,
        state: {
          async loadSessionMessages() {
            return []
          },
        },
        payloads: {
          loadSessionPayloads: payloads.loadSessionPayloads.bind(payloads),
          async mutateSessionPayloads(...args: Parameters<typeof mutate>) {
            entered()
            await gate
            return mutate(...args)
          },
        },
      },
      'source',
      'target'
    )
    await copying
    preferences.write('target', false)
    // 显式恢复跟随默认与初始JSON相同，也必须保留这次选择。
    preferences.writePreference('target', 'recall', null)
    preferences.setSourcePaused('target', 'workspace.filesystem-touches', false)
    preferences.setSourcePaused('target', 'task.lifecycle', true)
    release()
    await pending
    const restored = new SessionMemoryCaptureStore(join(root, 'preferences.json'))
    assert.equal(restored.isCaptureAllowed('target'), false)
    assert.equal(restored.isRecallAllowed('target'), true)
    assert.deepEqual(restored.readPreferences('target').pausedSourceIds, [
      'browser.current-page',
      'task.lifecycle',
    ])
  } finally {
    Reflect.set(storagePathService, 'resolvedDataRootDir', previousRoot)
    await rm(root, { recursive: true, force: true })
  }
})
