/**
 * @test-meta
 * title: execution DVD store
 * summary: main · persists session-local DVD recordings and active interactions.
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { ExecutionDvdStore } from '../../../main/storage/chat/ExecutionDvdStore'
import { storagePathService } from '../../../main/storage/core/PathService'

function summarizeRecordingEntries(
  entries: NonNullable<Awaited<ReturnType<ExecutionDvdStore['finalizeRecording']>>>['entries']
): string[] {
  return entries.flatMap((entry) => {
    if (entry.kind === 'delta') return entry.text
    if (entry.kind === 'event') return entry.event.type
    return []
  })
}

test('dvd store writes and reads recording by trigger message id', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-dvd-store-'))
  const store = new ExecutionDvdStore({
    getSessionWorkspaceDir: (sessionId) => join(dir, sessionId),
  })

  try {
    store.startRecording({
      sourceSessionId: 'session-1',
      triggerMessageId: 'message-1',
      metadata: { model: 'gpt-test' },
    })
    store.appendDelta('session-1', 'hello')
    store.appendEvent('session-1', { type: 'state', payload: { kind: 'done' } })
    const recording = await store.finalizeRecording('session-1')

    assert.equal(recording?.triggerMessageId, 'message-1')

    const loaded = await store.loadRecording({
      sessionId: 'session-1',
      triggerMessageId: 'message-1',
    })
    assert.equal(loaded?.metadata.model, 'gpt-test')
    assert.deepEqual(
      loaded?.entries.map((entry) => entry.kind),
      ['delta', 'event']
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('dvd store keeps overlapping recordings isolated by handle', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-dvd-store-'))
  const store = new ExecutionDvdStore({
    getSessionWorkspaceDir: (sessionId) => join(dir, sessionId),
  })

  try {
    const first = store.startRecording({
      sourceSessionId: 'session-1',
      triggerMessageId: 'message-1',
    })
    const second = store.startRecording({
      sourceSessionId: 'session-1',
      triggerMessageId: 'message-2',
    })

    first.appendDelta('old execution')
    second.appendDelta('new execution')
    first.appendEvent({ type: 'state', payload: { kind: 'aborted', message: 'superseded' } })
    second.appendEvent({ type: 'state', payload: { kind: 'done' } })

    const secondRecording = await second.finalize()
    const firstRecording = await first.finalize()

    assert.equal(firstRecording?.triggerMessageId, 'message-1')
    assert.equal(secondRecording?.triggerMessageId, 'message-2')
    assert.deepEqual(
      firstRecording ? summarizeRecordingEntries(firstRecording.entries) : [],
      ['old execution', 'state']
    )
    assert.deepEqual(
      secondRecording ? summarizeRecordingEntries(secondRecording.entries) : [],
      ['new execution', 'state']
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('dvd store treats a missing dvd directory as an empty recording list', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-dvd-store-'))
  const warnings: unknown[] = []
  const store = new ExecutionDvdStore({
    getSessionWorkspaceDir: (sessionId) => join(dir, sessionId),
    logger: {
      warn: (message, data) => {
        warnings.push({ message, data })
      },
    },
  })

  try {
    const triggerMessageIds = await store.listTriggerMessageIds('empty-session')
    const recording = await store.loadRecording({
      sessionId: 'empty-session',
      triggerMessageId: 'message-1',
    })

    assert.deepEqual(triggerMessageIds, [])
    assert.equal(recording, null)
    assert.deepEqual(warnings, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('dvd store read paths do not create empty session workspace directories', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-dvd-store-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(dir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => {
      const sessionDir = join(dir, sessionId)
      mkdirSync(sessionDir, { recursive: true })
      return sessionDir
    }

    const store = new ExecutionDvdStore()

    assert.deepEqual(await store.listTriggerMessageIds('empty-session'), [])
    assert.equal(await store.loadRecording({
      sessionId: 'empty-session',
      triggerMessageId: 'message-1',
    }), null)
    assert.deepEqual(await readdir(dir), [])
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(dir, { recursive: true, force: true })
  }
})

test('dvd store records user confirmation and input interactions on the active run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-dvd-store-'))
  const store = new ExecutionDvdStore({
    getSessionWorkspaceDir: (sessionId) => join(dir, sessionId),
  })

  try {
    store.startRecording({
      sourceSessionId: 'session-1',
      triggerMessageId: 'message-1',
    })
    store.appendConfirmationInteraction('session-1', {
      executionId: 'exec-1',
      approved: true,
      rejectionMessage: null,
      userActionCardResults: [
        {
          cardId: 'card-1',
          actionKind: 'acknowledge',
          approved: true,
        },
      ],
    })
    store.appendInputInteraction('session-1', {
      executionId: 'exec-2',
      answer: 'continue',
    })
    const recording = await store.finalizeRecording('session-1')

    const interactions = recording?.entries
      .filter((entry) => entry.kind === 'interaction')
      .map((entry) => entry.interaction)

    assert.deepEqual(interactions, [
      {
        kind: 'confirmation',
        executionId: 'exec-1',
        approved: true,
        rejectionMessage: null,
        userActionCardResults: [
          {
            cardId: 'card-1',
            actionKind: 'acknowledge',
            approved: true,
          },
        ],
      },
      {
        kind: 'input',
        executionId: 'exec-2',
        answer: 'continue',
      },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
