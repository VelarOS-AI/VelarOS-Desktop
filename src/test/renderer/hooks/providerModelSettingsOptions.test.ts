/**
 * @test-meta
 * title: Provider model settings options
 * summary: Renderer · 设置：验证 provider 列表的可见性和默认配置补全。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { AirJellyGatewayBaseURL, ChatProviderPresets } from '@velaros/core/constants/chat'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros/core/types'

import {
  buildProviderPresetChatConfigPatch,
  buildProviderSettingsOptions,
} from '../../../renderer/src/hooks/settings/model/useProviderModelSettings'

const GenericGatewayProviderId = 'freellmapi' as ChatProviderId
const TestDir = dirname(fileURLToPath(import.meta.url))
const RepoRoot = resolve(TestDir, '../../../..')

function readRepoFile(path: string): string {
  return readFileSync(resolve(RepoRoot, path), 'utf8')
}

test('provider settings keeps AirJelly and the OpenAI-compatible gateway visible without debug features', () => {
  const hiddenOptions = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider: 'airjelly',
    includeDebugProviders: false,
  })

  assert.equal(
    hiddenOptions.some((option) => option.value === 'airjelly'),
    true
  )
  assert.equal(
    hiddenOptions.some((option) => option.value === GenericGatewayProviderId),
    true
  )
})

test('provider settings keeps the selected gateway provider visible without debug features', () => {
  const options = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider: GenericGatewayProviderId,
    includeDebugProviders: false,
  })

  assert.equal(
    options.some((option) => option.value === GenericGatewayProviderId),
    true
  )
})

test('model settings persists provider changes through chat config immediately', () => {
  const source = readRepoFile('src/renderer/src/hooks/settings/model/useModelSettings.ts')

  assert.match(source, /updateConfig/u)
  assert.match(source, /persist:\s*'immediate'/u)
  assert.match(source, /buildProviderPresetChatConfigPatch/u)
})

test('model settings exposes auxiliary model task controls', () => {
  const hookSource = readRepoFile('src/renderer/src/hooks/settings/model/useModelSettings.ts')
  const sectionSource = readRepoFile('src/renderer/src/components/settings/model/ModelSettingsSection.tsx')
  const contextSource = readRepoFile('src/renderer/src/hooks/app/provider/appContext.shared.ts')

  assert.match(contextSource, /auxiliaryModels/u)
  assert.match(contextSource, /setAuxiliaryModelConfig/u)
  assert.match(hookSource, /useAuxiliaryModelSettings/u)
  assert.match(sectionSource, /AuxiliaryModelSettingsCard/u)
})

test('model settings exposes automatic thinking translation as a model behavior switch', () => {
  const hookSource = readRepoFile('src/renderer/src/hooks/settings/model/useModelSettings.ts')
  const sectionSource = readRepoFile('src/renderer/src/components/settings/model/ModelSettingsSection.tsx')
  const contextSource = readRepoFile('src/renderer/src/hooks/app/provider/appContext.shared.ts')
  const providerSource = readRepoFile('src/renderer/src/hooks/app/provider/AppConfigProvider.tsx')
  const actionSource = readRepoFile('src/renderer/src/hooks/app/provider/useSystemConfigActions.ts')
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')

  assert.match(contextSource, /autoTranslateThinking/u)
  assert.match(contextSource, /setAutoTranslateThinking/u)
  assert.match(providerSource, /runtimeConfig\.autoTranslateThinking/u)
  assert.match(actionSource, /setAutoTranslateThinking/u)
  assert.match(hookSource, /autoTranslateThinkingCard/u)
  assert.match(hookSource, /setAutoTranslateThinking/u)
  assert.match(sectionSource, /ThinkingTranslationSettingsCard/u)
  assert.match(zhMessages, /thinkingAutoTranslateLabel: '自动翻译思考过程'/u)
  assert.match(enMessages, /thinkingAutoTranslateLabel: 'Auto-translate thinking'/u)
})

test('provider preset patch falls back to AirJelly defaults for persistence', () => {
  assert.deepEqual(buildProviderPresetChatConfigPatch('airjelly', []), {
    provider: 'airjelly',
    apiKey: 'airjelly-dev',
    baseURL: AirJellyGatewayBaseURL,
    model: 'auto',
  })
})

test('provider preset patch persists the selected provider runtime values', () => {
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'airjelly',
      enabled: true,
      apiKey: 'airjelly-team-key',
      baseURL: 'https://airjelly.example/v1',
      defaultModel: 'pro',
    },
  ]

  assert.deepEqual(buildProviderPresetChatConfigPatch('airjelly', providerRuntimeConfigs), {
    provider: 'airjelly',
    apiKey: 'airjelly-team-key',
    baseURL: 'https://airjelly.example/v1',
    model: 'pro',
  })
})
