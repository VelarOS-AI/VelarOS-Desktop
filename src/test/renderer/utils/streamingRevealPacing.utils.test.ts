/**
 * @test-meta
 * title: 流式显示统一步长
 * summary: 渲染层 · 工具函数：正文、思考和表格共用同一套追赶步长。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveStreamingRevealStepCharacters } from '../../../renderer/src/utils/streaming/streamingRevealPacing.utils'

test('streaming reveal pacing keeps small backlogs character-by-character and accelerates larger backlogs', () => {
  assert.equal(resolveStreamingRevealStepCharacters(1), 1)
  assert.equal(resolveStreamingRevealStepCharacters(96), 1)
  assert.equal(resolveStreamingRevealStepCharacters(200), 4)
  assert.equal(resolveStreamingRevealStepCharacters(1024), 12)
  assert.equal(resolveStreamingRevealStepCharacters(4096), 32)
  assert.equal(resolveStreamingRevealStepCharacters(20_000), 64)
})
