import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatSessionPayloadSnapshot } from '@velaros/ipc/protocol'

import { ChatPayloadStore } from '@main/application/state/ChatPayloadStore'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-product-payloads-'))
  const archive = (id: string) => join(root, id, 'archive')
  const store = new ChatPayloadStore({
    resolveArchivePath: archive,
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
  }
}

function toolPath(archive: string, key: string) {
  return join(archive, 'payloads/tools', `${createHash('sha256').update(key).digest('hex')}.json`)
}

void test('malformed payload bytes and unsupported formats fail loading without dropping entries', async () => {
  const f = await fixture()
  try {
    const path = toolPath(f.archive('session'), 'tool')
    for (const bytes of ['', '{broken', JSON.stringify({ version: 0, key: 'tool', payload: {} })]) {
      await f.store.saveSessionPayloads(snapshot())
      await writeFile(path, bytes)
      await assert.rejects(f.store.loadSessionPayloads('session'), { code: 'STORAGE_READ_FAILED' })
      assert.equal(await readFile(path, 'utf8'), bytes)
    }
  } finally {
    await f.dispose()
  }
})

void test('all payload partitions round trip and accepted inputs are isolated from caller mutation', async () => {
  const f = await fixture()
  try {
    const input = snapshot()
    Reflect.set(input.assistantMessages.assistant!, 'productMetadata', { preserved: true })
    Reflect.set(input.toolResults.tool!, 'productMetadata', { preserved: true })
    const expected = structuredClone(input)
    const writing = f.store.saveSessionPayloads(input)
    input.userMessages.user.textBlocks[0] = 'mutated'
    input.toolResults.tool.displayResult = 'mutated'
    await writing
    assert.deepEqual(await f.store.loadSessionPayloads('session'), expected)
    const restored = new ChatPayloadStore({
      resolveArchivePath: f.archive,
    })
    assert.deepEqual(
      (await restored.loadSessionPayloads('session')).toolResults.tool?.displayResult,
      {
        text: 'preview',
      }
    )
  } finally {
    await f.dispose()
  }
})

void test('malformed complete payload snapshots reject both saves without deleting existing blobs', async () => {
  const f = await fixture()
  try {
    const original = snapshot()
    await f.store.saveSessionPayloads(original)
    const mutations: Array<(input: ChatSessionPayloadSnapshot) => void> = [
      (input) => {
        Reflect.deleteProperty(input, 'userMessages')
      },
      (input) => {
        Reflect.set(input, 'assistantMessages', [])
      },
      (input) => {
        input.userMessages.user!.role = 'assistant'
      },
      (input) => {
        input.assistantMessages.assistant!.role = 'user'
      },
      (input) => {
        input.assistantMessages.assistant!.timestamp = Number.NaN
      },
      (input) => {
        Reflect.set(input.userMessages.user!, 'messageId', 1)
      },
      (input) => {
        Reflect.set(input.userMessages.user!, 'textBlocks', [1])
      },
      (input) => {
        Reflect.set(input.userMessages.user!, 'toolCalls', [
          { toolCallId: 't', toolName: 'tool', args: [] },
        ])
      },
      (input) => {
        Reflect.set(input.userMessages.user!, 'imageAttachments', [{ id: 'image', kind: 'image' }])
      },
      (input) => {
        input.userMessages[' '] = input.userMessages.user!
      },
      (input) => {
        input.toolResults.tool!.serializedResult = ' '
      },
      (input) => {
        Reflect.deleteProperty(input.toolResults.tool!, 'displayResult')
      },
      (input) => {
        Reflect.set(input.toolResults.tool!, 'hash', 1)
      },
    ]
    for (const mutate of mutations) {
      const input = snapshot()
      mutate(input)
      await assert.rejects(f.store.saveSessionPayloads(input), { code: 'VALIDATION' })
      assert.throws(() => f.store.saveSessionPayloadsSync(input), { code: 'VALIDATION' })
      assert.deepEqual(await f.store.loadSessionPayloads('session'), original)
    }
  } finally {
    await f.dispose()
  }
})

void test('invalid synchronous payload input leaves an accepted asynchronous snapshot eligible to commit', async () => {
  const f = await fixture()
  const ready = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  const originalWrite = Reflect.get(f.store, 'writeJsonBlobIfChanged').bind(f.store)
  Reflect.set(f.store, 'writeJsonBlobIfChanged', async (...args: unknown[]) => {
    await originalWrite(...args)
    ready.resolve()
    await gate.promise
  })
  const accepted = f.store.saveSessionPayloads(snapshot())
  try {
    await ready.promise
    const invalid = snapshot()
    Reflect.set(invalid.userMessages.user!, 'textBlocks', [1])
    assert.throws(() => f.store.saveSessionPayloadsSync(invalid), { code: 'VALIDATION' })
    gate.resolve()
    await accepted
    assert.deepEqual(await f.store.loadSessionPayloads('session'), snapshot())
  } finally {
    gate.resolve()
    await Promise.allSettled([accepted])
    await f.dispose()
  }
})

void test('complete snapshots replace previous blobs and empty snapshots clear every partition', async () => {
  const f = await fixture()
  try {
    await f.store.saveSessionPayloads(snapshot())
    const next = snapshot()
    next.toolResults = { other: { serializedResult: 'other', displayResult: null } }
    await f.store.saveSessionPayloads(next)
    assert.deepEqual(Object.keys((await f.store.loadSessionPayloads('session')).toolResults), [
      'other',
    ])
    await f.store.saveSessionPayloads({
      sessionId: 'session',
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    })
    assert.equal(existsSync(f.archive('session')), false)
  } finally {
    await f.dispose()
  }
})

void test('read and both save paths report inaccessible blobs without replacing the original path', async () => {
  const f = await fixture()
  try {
    const path = toolPath(f.archive('session'), 'tool')
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'original'), 'keep')
    const storageError = { code: 'STORAGE_READ_FAILED' }
    await assert.rejects(f.store.loadSessionPayloads('session'), storageError)
    await assert.rejects(f.store.saveSessionPayloads(snapshot()), storageError)
    assert.throws(() => f.store.saveSessionPayloadsSync(snapshot()), storageError)
    assert.equal(await readFile(join(path, 'original'), 'utf8'), 'keep')
  } finally {
    await f.dispose()
  }
})

void test('closing payload admission prevents late writes and reads never recreate deleted directories', async () => {
  const f = await fixture()
  try {
    await f.store.saveSessionPayloads(snapshot())
    await f.store.closeSessionWrites('session')
    await rm(join(f.root, 'session'), { recursive: true, force: true })
    await f.store.saveSessionPayloads(snapshot())
    assert.throws(() => f.store.saveSessionPayloadsSync(snapshot()))
    assert.deepEqual(await f.store.loadSessionPayloads('session'), {
      sessionId: 'session',
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    })
    assert.equal(existsSync(join(f.root, 'session')), false)
  } finally {
    await f.dispose()
  }
})
