/**
 * @test-meta
 * title: Provider model settings options
 * summary: Renderer · 设置：验证调试 provider 只在调试入口中展示。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatProviderPresets } from '@velaros/core/constants/chat'
import type { ChatProviderId } from '@velaros/core/types'

import { buildProviderSettingsOptions } from '../../../renderer/src/hooks/settings/model/useProviderModelSettings'

const FreeLLMApiProviderId = 'freellmapi' as ChatProviderId

test('provider settings hides debug providers until debug features are enabled', () => {
  const hiddenOptions = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider: 'airjelly',
    includeDebugProviders: false,
  })
  const visibleOptions = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider: 'airjelly',
    includeDebugProviders: true,
  })

  assert.equal(hiddenOptions.some((option) => option.value === FreeLLMApiProviderId), false)
  assert.equal(visibleOptions.some((option) => option.value === FreeLLMApiProviderId), true)
})

test('provider settings keeps the selected debug provider visible so users can leave it', () => {
  const options = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider: FreeLLMApiProviderId,
    includeDebugProviders: false,
  })

  assert.equal(options.some((option) => option.value === FreeLLMApiProviderId), true)
})
