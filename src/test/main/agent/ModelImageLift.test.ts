/**
 * @test-meta
 * title: 通用模型图片提升
 * summary: 主进程 · agent：验证非 browser 工具通过 modelImage 提升为模型可见图片并剥离文本 base64。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { liftGenericModelImage } from '@velaros/agent-runtime'

function baseResult() {
  return { toolCallId: 'c1', toolName: 'computer_screenshot', result: undefined as unknown }
}

test('liftGenericModelImage promotes a tool output image and strips base64 from text', () => {
  const rawOutput = {
    width: 1440,
    height: 900,
    format: 'jpeg',
    modelImage: { data: 'BASE64DATA', mediaType: 'image/jpeg' },
  }
  const lifted = liftGenericModelImage({ ...baseResult(), result: rawOutput }, rawOutput)

  assert.deepEqual(lifted.modelImage, { data: 'BASE64DATA', mediaType: 'image/jpeg' })
  // 文本面结果只保留元数据，base64 不再出现
  assert.equal((lifted.result as Record<string, unknown>).width, 1440)
  assert.equal('modelImage' in (lifted.result as Record<string, unknown>), false)
})

test('liftGenericModelImage leaves results without a modelImage untouched', () => {
  const rawOutput = { ok: true }
  const lifted = liftGenericModelImage({ ...baseResult(), result: rawOutput }, rawOutput)
  assert.equal(lifted.modelImage, undefined)
  assert.deepEqual(lifted.result, { ok: true })
})

test('liftGenericModelImage does not override an already-attached image (browser path)', () => {
  const rawOutput = { modelImage: { data: 'NEW', mediaType: 'image/jpeg' } }
  const existing = {
    ...baseResult(),
    result: { meta: 1 },
    modelImage: { data: 'BROWSER', mediaType: 'image/png' as const },
  }
  const lifted = liftGenericModelImage(existing, rawOutput)
  assert.deepEqual(lifted.modelImage, { data: 'BROWSER', mediaType: 'image/png' })
})

test('liftGenericModelImage ignores malformed or unsupported image payloads', () => {
  for (const bad of [
    { modelImage: { data: '', mediaType: 'image/jpeg' } },
    { modelImage: { data: 'x', mediaType: 'image/gif' } },
    { modelImage: { mediaType: 'image/jpeg' } },
    { modelImage: 'not-an-object' },
  ]) {
    const lifted = liftGenericModelImage({ ...baseResult(), result: bad }, bad)
    assert.equal(lifted.modelImage, undefined)
  }
})
