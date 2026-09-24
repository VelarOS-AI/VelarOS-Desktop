import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ChatSessionPayloadSnapshot } from '@velaros-ai/agent/protocol'
import { ChatPayloadStore, type ChatPayloadStoreOptions } from '@main/platform/application/state/ChatPayloadStore'

async function fixture(overrides: Partial<ChatPayloadStoreOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-product-payloads-'))
  const archive = (id: string) => join(root, id, 'archive')
  const store = new ChatPayloadStore({
    resolveArchivePath: archive,
    compactToolResult: (value) => value,
    preserveRuntimePayloads: (existing, next) => ({
      ...next,
      toolResults: { ...existing.toolResults, ...next.toolResults },
    }),
    ...overrides,
  })
  return { root, archive, store, dispose: () => rm(root, { recursive: true, force: true }) }
}

function snapshot(sessionId = 'session'): ChatSessionPayloadSnapshot {
  return {
    sessionId,
    userMessages: {
      user: {
        role: 'user',
        messageId: 'user',
        timestamp: 1,
        textBlocks: ['request'],
        toolCalls: [],
      },
    },
    assistantMessages: {
      assistant: {
        role: 'assistant',
        messageId: 'assistant',
        timestamp: 2,
        textBlocks: ['answer'],
        toolCalls: [],
      },
    },
    toolResults: { tool: { serializedResult: 'full result', displayResult: { text: 'preview' } } },
    widgetArtifacts: {
      widget: {
        artifactId: 'artifact',
        versionId: 'version',
        title: 'Preview',
        htmlSource: '<p>source</p>',
        compiledHtml: '<p>compiled</p>',
        sessionId,
        createdFromMessageId: 'assistant',
        createdFromToolCallId: 'tool',
        createdAt: 3,
      },
    },
  }
}

function toolPath(archive: string, key: string) {
  return join(archive, 'payloads/tools', `${createHash('sha256').update(key).digest('hex')}.json`)
}

test('all payload partitions round trip and accepted inputs are isolated from caller mutation', async () => {
  const f = await fixture()
  try {
    const input = snapshot()
    const expected = structuredClone(input)
    const writing = f.store.saveSessionPayloads(input)
    input.userMessages.user.textBlocks[0] = 'mutated'
    input.toolResults.tool.displayResult = 'mutated'
    input.widgetArtifacts!.widget.compiledHtml = 'mutated'
    await writing
    assert.deepEqual(await f.store.loadSessionPayloads('session'), expected)
    const restored = new ChatPayloadStore({
      resolveArchivePath: f.archive,
      compactToolResult: (value) => ({ restored: value }),
      preserveRuntimePayloads: (_existing, next) => next,
    })
    assert.deepEqual((await restored.loadToolPayload('session', 'tool'))?.displayResult, {
      restored: { text: 'preview' },
    })
  } finally {
    await f.dispose()
  }
})

test('preservation options are captured on admission and explicit empty snapshots clear every partition', async () => {
  const f = await fixture()
  try {
    await f.store.saveSessionPayloads(snapshot())
    const next = snapshot()
    next.toolResults = { other: { serializedResult: 'other', displayResult: null } }
    const options = { preserveRuntimePayloads: true }
    const writing = f.store.saveSessionPayloads(next, options)
    options.preserveRuntimePayloads = false
    await writing
    assert.deepEqual(
      Object.keys((await f.store.loadSessionPayloads('session')).toolResults).sort(),
      ['other', 'tool']
    )
    await f.store.saveSessionPayloads(
      { sessionId: 'session', userMessages: {}, assistantMessages: {}, toolResults: {} },
      { preserveRuntimePayloads: true }
    )
    assert.equal(existsSync(f.archive('session')), false)
  } finally {
    await f.dispose()
  }
})

test('read and both save paths report inaccessible blobs without replacing the original path', async () => {
  const f = await fixture()
  try {
    const path = toolPath(f.archive('session'), 'tool')
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'original'), 'keep')
    const storageError = { code: 'STORAGE_READ_FAILED' }
    await assert.rejects(f.store.loadToolPayload('session', 'tool'), storageError)
    await assert.rejects(f.store.saveSessionPayloads(snapshot()), storageError)
    assert.throws(() => f.store.saveSessionPayloadsSync(snapshot()), storageError)
    assert.equal(await readFile(join(path, 'original'), 'utf8'), 'keep')
  } finally {
    await f.dispose()
  }
})

test('an unreadable partition cannot masquerade as an empty snapshot during a merge', async () => {
  const f = await fixture()
  try {
    const path = join(f.archive('session'), 'payloads/tools')
    await mkdir(join(f.archive('session'), 'payloads'), { recursive: true })
    await writeFile(path, 'original partition failure')
    await assert.rejects(f.store.loadSessionPayloads('session'), { code: 'STORAGE_READ_FAILED' })
    await assert.rejects(
      f.store.saveSessionPayloads(snapshot(), { preserveRuntimePayloads: true }),
      { code: 'STORAGE_READ_FAILED' }
    )
    assert.throws(
      () => f.store.saveSessionPayloadsSync(snapshot(), { preserveRuntimePayloads: true }),
      { code: 'STORAGE_READ_FAILED' }
    )
    assert.equal(await readFile(path, 'utf8'), 'original partition failure')
  } finally {
    await f.dispose()
  }
})

test('a queued mutation cannot write into another session or create that session directory', async () => {
  const f = await fixture()
  try {
    await f.store.saveSessionPayloads(snapshot())
    await assert.rejects(
      f.store.mutateSessionPayloads('session', () => snapshot('other')),
      {
        code: 'VALIDATION',
        context: { userMessage: { key: 'errors.storage.payloadSessionMismatch' } },
      }
    )
    assert.equal(existsSync(f.archive('other')), false)
    assert.deepEqual(await f.store.loadSessionPayloads('session'), snapshot())
  } finally {
    await f.dispose()
  }
})

test('closing payload admission prevents late writes and reads never recreate deleted directories', async () => {
  const f = await fixture()
  try {
    await f.store.saveSessionPayloads(snapshot())
    await f.store.closeSessionWrites('session')
    await rm(join(f.root, 'session'), { recursive: true, force: true })
    await f.store.saveSessionPayloads(snapshot())
    await assert.rejects(f.store.mutateSessionPayloads('session', () => snapshot()))
    assert.throws(() => f.store.saveSessionPayloadsSync(snapshot()))
    assert.deepEqual(await f.store.loadSessionPayloads('session'), {
      sessionId: 'session',
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    })
    assert.equal(await f.store.loadToolPayload('session', 'tool'), null)
    assert.equal(existsSync(join(f.root, 'session')), false)
  } finally {
    await f.dispose()
  }
})
