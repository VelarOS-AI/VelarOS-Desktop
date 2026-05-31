/**
 * @test-meta
 * title: 格式工具函数
 * summary: 渲染层 · 工具函数工具函数：格式的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { formatRoundedKNumber } from '../../../renderer/src/utils/format/numberFormat.utils'

test('formatRoundedKNumber rounds values to whole k units', () => {
  assert.equal(formatRoundedKNumber('en-US', 0), '0k')
  assert.equal(formatRoundedKNumber('en-US', 499), '0k')
  assert.equal(formatRoundedKNumber('en-US', 500), '1k')
  assert.equal(formatRoundedKNumber('en-US', 1_499), '1k')
  assert.equal(formatRoundedKNumber('en-US', 1_500), '2k')
  assert.equal(formatRoundedKNumber('en-US', 1_050_000), '1,050k')
})
