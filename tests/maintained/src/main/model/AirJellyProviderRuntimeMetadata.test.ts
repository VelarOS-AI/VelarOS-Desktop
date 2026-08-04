import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import type { ChatProviderId } from '@velaros-ai/model'
import { ProviderScriptRegistry } from '@velaros-ai/model/node'

import { resolveProviderScriptContextWindow } from '@velaros-ai/model/ProviderScriptContextWindow'

const AirJellyProviderId = 'airjelly' as ChatProviderId

interface GatewayModelFixture {
  readonly provider: string
  readonly model: string
  readonly region?: string
  readonly inputModalities?: readonly ('text' | 'image' | 'audio')[]
}

async function resolveAirJellyRuntimeMetadata(
  gatewayModel: GatewayModelFixture,
  selectedModel = 'pro',
  openRouterModels: readonly Readonly<Record<string, unknown>>[] = []
) {
  const root = mkdtempSync(join(tmpdir(), 'velaros-airjelly-context-'))
  const configPath = join(root, 'dev.json')
  const providerScriptPath = resolve('scripts/provider-scripts/airjelly-provider.js')
  const originalFetch = globalThis.fetch
  const originalRefreshToken = process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN

  try {
    writeFileSync(
      configPath,
      JSON.stringify({ providerScripts: { enabled: true, scripts: [providerScriptPath] } }),
      'utf8'
    )
    process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN = 'test-refresh-token'
    globalThis.fetch = async (input) => {
      const url = String(input)
      if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
        return Response.json({
          access_token: 'test-access-token',
          refresh_token: 'test-refresh-token',
          expires_in: 3600,
        })
      }
      if (url.includes('/api/ai/agent-model')) {
        assert.equal(
          new URL(url).searchParams.get('tier'),
          selectedModel === 'auto' ? null : selectedModel
        )
        return Response.json(gatewayModel)
      }
      if (url === 'https://openrouter.ai/api/v1/models') {
        return Response.json({ data: openRouterModels })
      }
      throw new Error(`Unexpected AirJelly test request: ${url}`)
    }

    const registry = new ProviderScriptRegistry({
      configPaths: [configPath],
      cwd: root,
      homeDir: root,
      hostBridge: {
        getUserDataPath: () => root,
        getAppVersion: () => '0.1.19-test',
      },
    })
    return await registry.resolveRuntimeMetadata(
      {
        provider: AirJellyProviderId,
        apiKey: 'airjelly-managed',
        baseURL: 'https://airjelly.example',
      },
      selectedModel
    )
  } finally {
    globalThis.fetch = originalFetch
    if (originalRefreshToken === undefined) delete process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN
    else process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN = originalRefreshToken
    rmSync(root, { force: true, recursive: true })
  }
}

void test('AirJelly runtime metadata follows the concrete gateway model capacity', async () => {
  const metadata = await resolveAirJellyRuntimeMetadata({
    provider: 'bedrock',
    model: 'global.anthropic.claude-sonnet-4-6',
    region: 'us-east-1',
  })

  assert.equal(metadata?.model, 'pro')
  assert.equal(metadata?.contextWindow, 200_000)
  assert.equal(metadata?.providerModel, 'anthropic/global.anthropic.claude-sonnet-4-6')
  assert.deepEqual(metadata?.inputModalities, ['text', 'image'])
  assert.equal(
    resolveProviderScriptContextWindow({
      providerId: AirJellyProviderId,
      runtimeModel: metadata?.providerModel ?? '',
      metadata,
    }),
    1_000_000
  )
})

void test('recognizes image input across supported Claude transports and families', async () => {
  const models: readonly GatewayModelFixture[] = [
    { provider: 'bedrock', model: 'us.anthropic.claude-haiku-4-5' },
    { provider: 'bedrock', model: 'global.anthropic.claude-sonnet-4-6' },
    { provider: 'anthropic', model: 'claude-opus-4-8' },
    { provider: 'anthropic', model: 'claude-sonnet-latest' },
    { provider: 'anthropic', model: 'claude-3-7-sonnet-20250219' },
    { provider: 'openrouter', model: 'anthropic/claude-sonnet-4.6' },
  ]

  for (const model of models) {
    const metadata = await resolveAirJellyRuntimeMetadata(model)
    assert.deepEqual(
      metadata?.inputModalities,
      ['text', 'image'],
      `${model.provider}/${model.model}`
    )
  }
})

void test('uses the OpenRouter model catalog when AirJelly omits concrete model modalities', async () => {
  const metadata = await resolveAirJellyRuntimeMetadata(
    { provider: 'openrouter', model: 'moonshotai/kimi-k2.6', inputModalities: [] },
    'lite',
    [
      {
        id: 'moonshotai/kimi-k2.6',
        architecture: { input_modalities: ['text', 'image'], modality: 'text+image->text' },
      },
    ]
  )

  assert.deepEqual(metadata?.inputModalities, ['text', 'image'])
})

void test('keeps explicit modality metadata authoritative and unknown models text-only', async () => {
  const explicitlyTextOnly = await resolveAirJellyRuntimeMetadata({
    provider: 'bedrock',
    model: 'global.anthropic.claude-sonnet-4-6',
    inputModalities: ['text'],
  })
  const deepSeek = await resolveAirJellyRuntimeMetadata(
    {
      provider: 'deepseek',
      model: 'deepseek-reasoner',
    },
    'auto'
  )

  assert.deepEqual(explicitlyTextOnly?.inputModalities, ['text'])
  assert.deepEqual(deepSeek?.inputModalities, ['text'])
})

void test('keeps explicit and unknown provider-script context windows', () => {
  assert.equal(
    resolveProviderScriptContextWindow({
      providerId: AirJellyProviderId,
      runtimeModel: 'anthropic/global.anthropic.claude-sonnet-4-6',
      metadata: {
        contextWindow: 200_000,
        config: {
          provider: 'bedrock',
          model: 'global.anthropic.claude-sonnet-4-6',
          contextWindow: 256_000,
        },
      },
    }),
    256_000
  )
  assert.equal(
    resolveProviderScriptContextWindow({
      providerId: AirJellyProviderId,
      runtimeModel: 'unknown-model',
      metadata: {
        contextWindow: 200_000,
        config: { provider: 'unknown', model: 'unknown-model' },
      },
    }),
    200_000
  )
})
