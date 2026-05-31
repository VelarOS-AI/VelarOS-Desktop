/**
 * @test-meta
 * title: 数据记录
 * summary: 共享 · 工具函数：验证数据记录的核心行为与回归场景。
 * area: shared
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { readFirstString } from '@velaros/core/utils/unknownJsonRecord'

test('readFirstString returns the first trimmed non-blank string scalar', () => {
  assert.equal(
    readFirstString(undefined, null, 42, '   ', '  path/to/file.ts  '),
    'path/to/file.ts'
  )
  assert.equal(readFirstString(false, [], {}, '   '), null)
})
