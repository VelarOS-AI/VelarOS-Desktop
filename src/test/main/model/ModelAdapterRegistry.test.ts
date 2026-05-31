/**
 * @test-meta
 * title: 模型适配器注册表
 * summary: 主进程 · 模型：验证模型适配器注册表的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { modelAdapterRegistry } from '@velaros/model-runtime'

import { ChatProviderPresets } from '../../../shared/constants/chat'

test('model adapter registry supports every configured chat provider', () => {
  ChatProviderPresets.forEach((preset) => {
    assert.equal(
      modelAdapterRegistry.supportsProvider(preset.id),
      true,
      `${preset.id} should have a model adapter`
    )
  })
})
