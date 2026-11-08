import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatPersistedMessageEnvelope, ChatSessionStateSaveSnapshot } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { ChatStateStore } from '@main/application/state/ChatStateStore'
import type { SessionManifest } from '@main/domain/types/HistoryTypes'
import { getChunkPath, getMessagePayloadPath, hashJson } from '@main/utils/history'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-message-objects-'))
  const archive = (id: string) => join(root, id, 'archive')
  const state = new ChatStateStore({
    paths: {
      getSessionArchivePath: archive,
      getMemberSessionPath: (id) => join(root, id),
      getChatSessionsPath: () => root,
    },
    isTurnInput: (message) => message.role === 'user',
  })
  return { root, archive, state, dispose: () => rm(root, { recursive: true, force: true }) }
}

function message(id: string): ChatPersistedMessageEnvelope {
  return { id, role: 'user', timestamp: 1, blocks: [{ type: 'future-product-block', text: id }] }
}

function snapshot(ids = ['message']): ChatSessionStateSaveSnapshot {
  return {
    version: 2,
    session: { activeBranchId: 'main', title: 'original' },
    timeline: { key: 'branch:main', messages: ids.map(message), messagePaging: null },
    workerThreads: [],
    payloads: Object.fromEntries(ids.map((id) => [id, `opaque:${id}`])),
  }
}

async function manifest(dir: string): Promise<SessionManifest> {
  return JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
}

void test('one public response carries exact opaque payloads, including special IDs and caller mutation isolation', async () => {
  const f = await fixture()
  try {
    const input = snapshot(['constructor', '__proto__'])
    input.payloads = Object.fromEntries([
      ['constructor', 'not product JSON; Main must keep it opaque'],
      ['__proto__', JSON.stringify({ image: 'x'.repeat(32768) })],
      ['worker-only', 'worker bytes'],
    ])
    input.workerThreads = [
      {
        threadId: ' worker ',
        title: 'details',
        messages: [message('constructor'), message('worker-only')],
      },
    ]
    const expected = structuredClone(input.payloads)
    const writing = f.state.saveSession('session', input)
    Reflect.set(input.payloads, 'constructor', 'mutated')
    input.payloads['__proto__'] = 'mutated'
    await writing
    const entry = (await f.state.loadSession('session'))!
    assert.deepEqual(
      entry.payloads,
      Object.fromEntries(Object.entries(expected).filter(([id]) => id !== 'worker-only'))
    )
    assert.equal(Object.hasOwn(entry.payloads, '__proto__'), true)
    const flat = JSON.parse(entry.data)
    assert.deepEqual(flat.messages, snapshot(['constructor', '__proto__']).timeline.messages)
    assert.deepEqual(flat.workerThreads[0].messages, [])
    assert.equal(entry.data.includes('x'.repeat(1024)), false)
    assert.equal(entry.data.includes('not product JSON'), false)
    assert.deepEqual(
      (await f.state.loadWorkerThreadDetail('session', ' worker ')).payloads,
      Object.fromEntries(Object.entries(expected).filter(([id]) => id !== '__proto__'))
    )
    assert.deepEqual((await f.state.loadOlderMessages('session', 2, 2)).payloads, entry.payloads)
    const dir = f.archive('session')
    const root = await manifest(dir)
    const chunkRaw = await readFile(
      getChunkPath(dir, root.timeline.key, root.timeline.chunks[0]!.hash),
      'utf8'
    )
    assert.equal(chunkRaw.includes('not product JSON'), false)
    const chunk = JSON.parse(chunkRaw)
    assert.equal(Object.hasOwn(chunk.messages[0], 'serialized'), false)
    const blob = JSON.parse(
      await readFile(getMessagePayloadPath(dir, chunk.messages[0].payloadRef), 'utf8')
    )
    assert.deepEqual(blob, { version: 2, payload: Reflect.get(expected, 'constructor') })
    assert.equal((await readdir(join(dir, 'payloads'))).length, 3)
  } finally {
    await f.dispose()
  }
})

void test('payload file identity includes the exact JSON wrapper bytes for lone surrogate strings', async () => {
  const f = await fixture()
  try {
    const input = snapshot(['a', 'b'])
    input.payloads = { a: String.fromCharCode(0xd800), b: String.fromCharCode(0xd801) }
    await f.state.saveSession('session', input)
    const entry = (await f.state.loadSession('session'))!
    assert.deepEqual(entry.payloads, input.payloads)
    const hashes = Object.values(input.payloads).map((payload) => hashJson({ version: 2, payload }))
    assert.notEqual(hashes[0], hashes[1])
    for (const hash of hashes)
      assert.equal(existsSync(getMessagePayloadPath(f.archive('session'), hash)), true)
  } finally {
    await f.dispose()
  }
})

void test('invalid UTF-8 cannot alias a legitimate replacement character through decoding', async () => {
  const f = await fixture()
  try {
    const input = snapshot()
    input.payloads.message = String.fromCharCode(0xfffd)
    await f.state.saveSession('session', input)
    const path = getMessagePayloadPath(
      f.archive('session'),
      hashJson({ version: 2, payload: input.payloads.message })
    )
    const bytes = await readFile(path)
    const offset = bytes.indexOf(Buffer.from(input.payloads.message!))
    assert.ok(offset >= 0)
    const broken = Buffer.concat([
      bytes.subarray(0, offset),
      Buffer.from([0x80]),
      bytes.subarray(offset + 3),
    ])
    assert.equal(broken.toString('utf8'), bytes.toString('utf8'))
    await writeFile(path, broken)
    await assert.rejects(f.state.loadSession('session'), { code: 'STORAGE_READ_FAILED' })
    await assert.rejects(f.state.saveSession('session', input), { code: 'STORAGE_READ_FAILED' })
    assert.deepEqual(await readFile(path), broken)
  } finally {
    await f.dispose()
  }
})

void test('referenced missing or malformed payload bytes fail the whole response without replacing files', async () => {
  const f = await fixture()
  try {
    const input = snapshot()
    input.workerThreads = [{ threadId: 'worker', messages: [message('message')] }]
    await f.state.saveSession('session', input)
    const dir = f.archive('session')
    const path = getMessagePayloadPath(
      dir,
      hashJson({ version: 2, payload: input.payloads.message })
    )
    const original = await readFile(path, 'utf8')
    const root = await readFile(join(dir, 'manifest.json'), 'utf8')
    for (const body of [
      null,
      '',
      '{broken',
      JSON.stringify({ version: 1, payload: 'previous' }),
      JSON.stringify({ version: 2, payload: 1 }),
    ]) {
      if (body === null) await rm(path)
      else await writeFile(path, body)
      await assert.rejects(f.state.loadSession('session'), { code: 'STORAGE_READ_FAILED' })
      await assert.rejects(f.state.loadStartupSessionState('session'), {
        code: 'STORAGE_READ_FAILED',
      })
      await assert.rejects(f.state.loadAllSessions(), AggregateError)
      await assert.rejects(f.state.loadOlderMessages('session', 1, 1), {
        code: 'STORAGE_READ_FAILED',
      })
      await assert.rejects(f.state.loadWorkerThreadDetail('session', 'worker'), {
        code: 'STORAGE_READ_FAILED',
      })
      if (body !== null) {
        await assert.rejects(f.state.saveSession('session', input), { code: 'STORAGE_READ_FAILED' })
        assert.throws(() => f.state.saveSessionSync('session', input), {
          code: 'STORAGE_READ_FAILED',
        })
        assert.equal(await readFile(path, 'utf8'), body)
      }
      assert.equal(await readFile(join(dir, 'manifest.json'), 'utf8'), root)
      await writeFile(path, original)
    }
    await rm(path)
    await mkdir(path)
    await writeFile(join(path, 'keep'), 'original')
    await assert.rejects(
      f.state.loadSession('session'),
      (error: unknown) =>
        error instanceof Error &&
        Reflect.get(error, 'code') === 'STORAGE_READ_FAILED' &&
        error.cause instanceof Error &&
        Reflect.get(error.cause, 'code') === 'EISDIR'
    )
    await assert.rejects(f.state.saveSession('session', input), { code: 'EISDIR' })
    assert.throws(
      () => f.state.saveSessionSync('session', input),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'STORAGE_READ_FAILED' &&
        error.cause === undefined &&
        error.context?.path === path
    )
    assert.equal(await readFile(join(path, 'keep'), 'utf8'), 'original')
    assert.equal(await readFile(join(dir, 'manifest.json'), 'utf8'), root)
  } finally {
    await f.dispose()
  }
})

void test('partial windows and unloaded workers retain every payload reference until a complete replacement removes it', async () => {
  const f = await fixture()
  try {
    const input = snapshot(Array.from({ length: 180 }, (_, index) => `m-${index}`))
    input.payloads = { 'm-0': 'unloaded prefix' }
    input.workerThreads = [
      { threadId: 'worker', title: 'first', messages: [message('worker-only')] },
    ]
    input.payloads['worker-only'] = 'unloaded worker'
    await f.state.saveSession('session', input)
    const dir = f.archive('session')
    const prefix = getMessagePayloadPath(dir, hashJson({ version: 2, payload: 'unloaded prefix' }))
    const worker = getMessagePayloadPath(dir, hashJson({ version: 2, payload: 'unloaded worker' }))
    const entry = (await f.state.loadSession('session'))!
    assert.deepEqual(entry.payloads, {})
    const partial = snapshot([])
    partial.timeline = {
      key: 'branch:main',
      messages: input.timeline.messages.slice(160),
      messagePaging: { loadedFromIndex: 160, totalCount: 180 },
    }
    partial.workerThreads = [{ threadId: 'worker', title: 'updated', messages: [] }]
    await f.state.saveSession('session', partial)
    assert.equal(existsSync(prefix), true)
    assert.equal(existsSync(worker), true)
    assert.deepEqual((await f.state.loadOlderMessages('session', 60, 60)).payloads, {
      'm-0': 'unloaded prefix',
    })
    assert.deepEqual((await f.state.loadWorkerThreadDetail('session', 'worker')).payloads, {
      'worker-only': 'unloaded worker',
    })
    const fresh = snapshot(['replacement'])
    fresh.payloads = {}
    f.state.saveSessionSync('session', fresh)
    assert.equal(existsSync(prefix), false)
    assert.equal(existsSync(worker), false)
    assert.deepEqual(await f.state.loadWorkerThreadDetail('session', 'worker'), {
      workerThread: null,
      payloads: {},
    })
  } finally {
    await f.dispose()
  }
})

void test('invalid opaque maps, unmatched IDs, private refs and inline serialized fields reject before any publication', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot())
    const dir = f.archive('session')
    const original = await readFile(join(dir, 'manifest.json'), 'utf8')
    const inputs = [snapshot(), snapshot(), snapshot(), snapshot(), snapshot()]
    Reflect.deleteProperty(inputs[0]!, 'payloads')
    Reflect.set(inputs[1]!, 'payloads', { message: 1 })
    inputs[2]!.payloads = { unrelated: 'cannot acquire ownership' }
    Reflect.set(inputs[3]!.timeline.messages[0]!, 'payloadRef', 'a'.repeat(64))
    Reflect.set(inputs[4]!.timeline.messages[0]!, 'serialized', { role: 'user' })
    for (const input of inputs) {
      await assert.rejects(f.state.saveSession('session', input), { code: 'VALIDATION' })
      assert.throws(() => f.state.saveSessionSync('session', input), { code: 'VALIDATION' })
      assert.equal(await readFile(join(dir, 'manifest.json'), 'utf8'), original)
    }
    const inherited = snapshot(['constructor'])
    inherited.payloads = {}
    await f.state.saveSession('session', inherited)
    assert.deepEqual((await f.state.loadSession('session'))!.payloads, {})
  } finally {
    await f.dispose()
  }
})
