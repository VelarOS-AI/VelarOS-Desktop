import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatConfig } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { ChatConfigState } from '@/hooks/chat/config/ChatConfigState'

const First: ChatConfig = { provider: 'openai', model: 'first-model' }
const Second: ChatConfig = { provider: 'openrouter', model: 'second-model' }

void test('a failed load exposes no guessed default and an explicit successful save recovers', async () => {
  const failure = new AppError('IPC', 'configuration unavailable')
  const written: ChatConfig[] = []
  const state = new ChatConfigState({
    load: async () => {
      throw failure
    },
    save: async (config) => {
      written.push(config)
    },
  })
  assert.deepEqual(state.getSnapshot(), { status: 'loading', config: null })
  await state.refresh()
  assert.deepEqual(state.getSnapshot(), { status: 'error', config: null, error: failure })
  await state.replace(First)
  assert.deepEqual(state.getSnapshot(), { status: 'saved', config: First })
  assert.deepEqual(written, [First])
})

void test('a selection is published only after durable save succeeds', async () => {
  const saving = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const state = new ChatConfigState({
    load: async () => First,
    save: async () => {
      entered.resolve()
      await saving.promise
    },
  })
  await state.refresh()
  const write = state.replace(Second)
  await entered.promise
  assert.deepEqual(state.getSnapshot(), { status: 'saving', config: First })
  saving.resolve()
  await write
  assert.deepEqual(state.getSnapshot(), { status: 'saved', config: Second })
})

void test('a late load cannot replace the explicit selection committed while it was in flight', async () => {
  const loaded = Promise.withResolvers<ChatConfig>()
  const entered = Promise.withResolvers<void>()
  const state = new ChatConfigState({
    load: () => {
      entered.resolve()
      return loaded.promise
    },
    save: async () => undefined,
  })
  const reading = state.refresh()
  await entered.promise
  await state.replace(Second)
  loaded.resolve(First)
  await reading
  assert.deepEqual(state.getSnapshot(), { status: 'saved', config: Second })
})

void test('rapid writes preserve disk order and a later failure keeps the last successful write', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const failure = new AppError('IPC', 'write failed')
  const written: ChatConfig[] = []
  const state = new ChatConfigState({
    load: async () => First,
    save: async (config) => {
      written.push(config)
      if (written.length === 1) {
        entered.resolve()
        await release.promise
      } else throw failure
    },
  })
  await state.refresh()
  const first = state.replace(Second)
  await entered.promise
  const second = state.replace(First)
  assert.deepEqual(written, [Second])
  release.resolve()
  await Promise.all([first, second])
  assert.deepEqual(written, [Second, First])
  assert.deepEqual(state.getSnapshot(), { status: 'error', config: Second, error: failure })
})

void test('a broadcast refresh waits for accepted writes before reading their committed value', async () => {
  let disk = First
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let reads = 0
  const state = new ChatConfigState({
    load: async () => {
      reads += 1
      return disk
    },
    save: async (config) => {
      entered.resolve()
      await release.promise
      disk = config
    },
  })
  const writing = state.replace(Second)
  await entered.promise
  const reading = state.refresh()
  assert.equal(reads, 0)
  release.resolve()
  await Promise.all([writing, reading])
  assert.equal(reads, 1)
  assert.deepEqual(state.getSnapshot(), { status: 'ready', config: Second })
})

void test('a later read failure discards the previously loaded global selection', async () => {
  let readable = true
  const failure = new AppError('IPC', 'settings read failed')
  const state = new ChatConfigState({
    load: async () => {
      if (!readable) throw failure
      return First
    },
    save: async () => undefined,
  })
  await state.refresh()
  readable = false
  await state.refresh()
  assert.deepEqual(state.getSnapshot(), { status: 'error', config: null, error: failure })
})
