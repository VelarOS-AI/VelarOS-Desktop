/**
 * @test-meta
 * title: Renderer localStorage store
 * summary: 渲染层 · 工具：统一管理 localStorage JSON 对象读写、fallback、normalize 和删除。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  createLocalStorageJsonStore,
  normalizeLocalStorageBooleanFlag,
} from '../../../renderer/src/utils/storage/localStorageStore'

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()

  public get length(): number {
    return this.values.size
  }

  public clear(): void {
    this.values.clear()
  }

  public getItem(key: string): Nullable<string> {
    return this.values.get(key) ?? null
  }

  public key(index: number): Nullable<string> {
    return Array.from(this.values.keys())[index] ?? null
  }

  public removeItem(key: string): void {
    this.values.delete(key)
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

function normalizeCountStoreValue(value: unknown): { count: number } {
  const record = isObject(value) ? (value as Record<string, unknown>) : null
  return record && isNumber(record.count) ? { count: record.count } : { count: 0 }
}

test('createLocalStorageJsonStore reads normalized values and falls back on invalid JSON', () => {
  const storage = new MemoryStorage()
  const store = createLocalStorageJsonStore({
    key: 'test-store',
    fallback: { count: 0 },
    normalize: normalizeCountStoreValue,
  })

  storage.setItem('test-store', '{"count":3}')
  assert.deepEqual(store.read(storage), { count: 3 })

  storage.setItem('test-store', '{bad')
  assert.deepEqual(store.read(storage), { count: 0 })
})

test('createLocalStorageJsonStore writes, updates, and removes JSON values', () => {
  const storage = new MemoryStorage()
  const store = createLocalStorageJsonStore({
    key: 'test-store',
    fallback: { count: 0 },
    normalize: normalizeCountStoreValue,
  })

  store.write({ count: 2 }, storage)
  assert.equal(storage.getItem('test-store'), '{"count":2}')

  const updated = store.update((current) => ({ count: current.count + 1 }), storage)
  assert.deepEqual(updated, { count: 3 })
  assert.equal(storage.getItem('test-store'), '{"count":3}')

  store.remove(storage)
  assert.equal(storage.getItem('test-store'), null)
})

test('createLocalStorageJsonStore does not share object fallback references', () => {
  const storage = new MemoryStorage()
  const store = createLocalStorageJsonStore({
    key: 'test-store',
    fallback: { values: [] as string[] },
  })

  const first = store.read(storage)
  first.values.push('leaked')

  assert.deepEqual(store.read(storage), { values: [] })
})

test('normalizeLocalStorageBooleanFlag accepts current JSON boolean values only', () => {
  assert.equal(normalizeLocalStorageBooleanFlag(true), true)
  assert.equal(normalizeLocalStorageBooleanFlag(false), false)
  assert.equal(normalizeLocalStorageBooleanFlag('1'), false)
  assert.equal(normalizeLocalStorageBooleanFlag(1), false)
})
