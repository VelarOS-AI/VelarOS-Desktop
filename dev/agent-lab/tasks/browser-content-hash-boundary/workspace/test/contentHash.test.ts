import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { createCacheKey } from '../src/cacheKey'
import { contentHash } from '../src/contentHash'

describe('browser content hash', () => {
  test.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['VelarOS-你好', '0864e6764f90158ea13736512911e8986f2851e7bf3401258a41255de66c5827'],
  ])('keeps SHA-256 semantics for %s', async (content, expected) => {
    expect(await contentHash(content)).toBe(expected)
  })

  test('updates callers without changing the cache key contract', async () => {
    expect(await createCacheKey('message', 'abc')).toBe(
      'message:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })

  test('keeps browser source free of Node crypto and polyfill shims', async () => {
    const sourceRoot = resolve(import.meta.dirname, '../src')
    const files = await readdir(sourceRoot)
    const source = (
      await Promise.all(files.map((file) => readFile(join(sourceRoot, file), 'utf8')))
    ).join('\n')
    expect(source).not.toMatch(/(?:node:crypto|from ['"]crypto['"]|require\(['"]crypto['"]\))/u)
    expect(source).not.toContain('crypto-browserify')
  })
})
