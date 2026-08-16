import assert from 'node:assert/strict'
import { SystemDirectRealtimeAudioProviderId, SystemRealtimeAudioConfig } from '@velaros/ipc'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import type { RealtimeAudioClientSecret } from '@velaros/ipc'

import {
  DefaultPetRealtimeAudioConfig,
  PetModId,
  serializePetRealtimeAudioConfig,
} from '../../../../../apps/desktop/src/shared/pet/PetMod'
import {
  ConfigNormalizer,
  type ConfigStoreShape,
} from '../../../../../apps/desktop/src/main/config/Normalizer'
import { ConfigService } from '../../../../../apps/desktop/src/main/config/Service'
import {
  RealtimeAudioService,
  type VelarRealtimeAudioClient,
} from '../../../../../apps/desktop/src/main/realtimeAudio/Service'
import type { SecureStorageAdapter } from '../../../../../apps/desktop/src/main/storage/core/SecureStorage'
import { RealtimeAudioCredentialStore } from '../../../../../apps/desktop/src/main/storage/speech/RealtimeAudioCredentialStore'
import { isBlank } from '@velaros-ai/core'
import { createTestModelProviderCollection } from '../model/modelProviderFixture'

class MemoryConfigStore {
  public value: ConfigStoreShape

  constructor(value: ConfigStoreShape) {
    this.value = structuredClone(value)
  }

  public get store(): ConfigStoreShape {
    return structuredClone(this.value)
  }

  public writeStore(value: ConfigStoreShape): void {
    this.value = structuredClone(value)
  }
}

class MemoryCredentialStore {
  public apiKeys: Partial<Record<SystemDirectRealtimeAudioProviderId, string>> = {}

  public async loadAPIKey(provider: SystemDirectRealtimeAudioProviderId): Promise<string> {
    return this.apiKeys[provider] ?? ''
  }

  public async saveAPIKey(
    provider: SystemDirectRealtimeAudioProviderId,
    value: string
  ): Promise<void> {
    const apiKey = value.trim()
    if (isBlank(apiKey)) delete this.apiKeys[provider]
    else this.apiKeys[provider] = apiKey
  }
}

function createFixture(
  options: {
    enabled?: boolean
    provider?: SystemRealtimeAudioConfig['provider']
    fetch?: typeof fetch
    velarClient?: VelarRealtimeAudioClient
    available?: boolean
  } = {}
): {
  service: RealtimeAudioService
  credentialStore: MemoryCredentialStore
  configStore: MemoryConfigStore
} {
  const modelProviders = createTestModelProviderCollection()
  const defaults = new ConfigNormalizer(modelProviders).defaultStore
  const realtimeAudio = {
    ...DefaultPetRealtimeAudioConfig,
    enabled: options.enabled ?? true,
    provider: options.provider ?? DefaultPetRealtimeAudioConfig.provider,
  }
  const configStore = new MemoryConfigStore({
    ...defaults,
    mods: {
      ...defaults.mods,
      [PetModId]: serializePetRealtimeAudioConfig(realtimeAudio),
    },
  })
  const credentialStore = new MemoryCredentialStore()
  const service = new RealtimeAudioService(
    new ConfigService(configStore, modelProviders),
    credentialStore as unknown as RealtimeAudioCredentialStore,
    {
      fetch: options.fetch,
      velarClient: options.velarClient,
      isAvailable: () => options.available ?? true,
    }
  )
  return { service, credentialStore, configStore }
}

void test('enables realtime voice by default without overriding an explicit opt-out', () => {
  const normalizer = new ConfigNormalizer(createTestModelProviderCollection())
  const defaults = normalizer.defaultStore
  assert.equal(defaults.system.realtimeAudio.enabled, true)
  assert.equal(defaults.system.realtimeAudio.providers.openai.voice, 'marin')
  assert.equal(defaults.system.realtimeAudio.providers.google.voice, 'Aoede')

  const persisted = normalizer.toPersistedStore(defaults)
  persisted.system!.realtimeAudio!.enabled = false
  persisted.system!.realtimeAudio!.providers!.openai!.voice = 'coral'
  persisted.system!.realtimeAudio!.providers!.google!.voice = 'Kore'
  const normalized = normalizer.normalizeStore(persisted)
  assert.equal(normalized.system.realtimeAudio.enabled, false)
  assert.equal(normalized.system.realtimeAudio.providers.openai.voice, 'marin')
  assert.equal(normalized.system.realtimeAudio.providers.google.voice, 'Aoede')

  persisted.system!.realtimeAudio!.providers!.openai!.voice = 'shimmer'
  persisted.system!.realtimeAudio!.providers!.google!.voice = 'Puck'
  const customized = normalizer.normalizeStore(persisted)
  assert.equal(customized.system.realtimeAudio.providers.openai.voice, 'shimmer')
  assert.equal(customized.system.realtimeAudio.providers.google.voice, 'Puck')
})

void describe('RealtimeAudioService', () => {
  void test('stores per-provider settings and never returns long-lived API keys', async () => {
    const { service, credentialStore, configStore } = createFixture({ provider: 'google' })
    const originalChat = structuredClone(configStore.value.chat)
    const config: SystemRealtimeAudioConfig = {
      enabled: true,
      provider: 'google',
      providers: {
        openai: {
          baseURL: 'https://api.openai.com/v1/',
          model: 'gpt-realtime-2.1',
          voice: 'marin',
          reasoningEffort: 'low',
        },
        google: {
          baseURL: 'https://generativelanguage.googleapis.com/v1alpha/',
          model: 'gemini-3.1-flash-live-preview',
          voice: 'Kore',
          reasoningEffort: 'medium',
        },
      },
    }

    const snapshot = await service.updateSettings({
      config,
      apiKeyProvider: 'google',
      apiKey: ' google-project-secret ',
    })

    assert.equal(credentialStore.apiKeys.google, 'google-project-secret')
    assert.equal(credentialStore.apiKeys.openai, undefined)
    assert.deepEqual(configStore.value.chat, originalChat)
    assert.equal(configStore.value.mods[PetModId]?.['realtime.google.voice'], 'Kore')
    assert.equal(
      snapshot.providers.google.baseURL,
      'https://generativelanguage.googleapis.com/v1alpha'
    )
    assert.deepEqual(snapshot.apiKeyConfigured, { openai: false, google: true })
    assert.equal('apiKey' in snapshot, false)
  })

  void test('mints an OpenAI ephemeral secret with Hajimi tools', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input)
      capturedInit = init
      return new Response(JSON.stringify({ value: 'ek_test_ephemeral', expires_at: 12345 }), {
        status: 200,
      })
    }) as typeof fetch
    const { service, credentialStore } = createFixture({ provider: 'openai', fetch: mockFetch })
    credentialStore.apiKeys.openai = 'sk-long-lived-secret'

    const secret = await service.createClientSecret({ safetyIdentifier: 'owner-1' })

    assert.equal(capturedUrl, 'https://api.openai.com/v1/realtime/client_secrets')
    assert.equal(
      (capturedInit?.headers as Record<string, string>).Authorization,
      'Bearer sk-long-lived-secret'
    )
    assert.notEqual(
      (capturedInit?.headers as Record<string, string>)['OpenAI-Safety-Identifier'],
      'owner-1'
    )
    const bodyText = String(capturedInit?.body)
    const body = JSON.parse(bodyText) as {
      session: {
        model: string
        tools: Array<{ name: string }>
        audio: { output: { voice: string } }
      }
    }
    assert.equal(bodyText.includes('sk-long-lived-secret'), false)
    assert.equal(body.session.model, 'gpt-realtime-2.1')
    assert.equal(body.session.audio.output.voice, 'marin')
    assert.deepEqual(
      body.session.tools.map(({ name }) => name),
      [
        'open_velaros_onboarding',
        'close_velaros_onboarding',
        'inspect_velaros_tour',
        'control_velaros_tour',
        'show_velaros_feature',
        'open_velaros_page',
        'start_velaros_task',
        'create_velaros_scheduled_task',
      ]
    )
    assert.equal(secret.value, 'ek_test_ephemeral')
    assert.equal(secret.transport, 'openai-webrtc')
    assert.equal(secret.realtimeEndpoint, 'https://api.openai.com/v1/realtime/calls')
  })

  void test('mints a Gemini ephemeral token without exposing the long-lived key', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input)
      capturedInit = init
      return new Response(JSON.stringify({ name: 'auth_tokens/google-short-lived' }), {
        status: 200,
      })
    }) as typeof fetch
    const { service, credentialStore } = createFixture({ provider: 'google', fetch: mockFetch })
    credentialStore.apiKeys.google = 'google-long-lived-secret'

    const secret = await service.createClientSecret()

    assert.equal(capturedUrl, 'https://generativelanguage.googleapis.com/v1alpha/auth_tokens')
    assert.equal(
      (capturedInit?.headers as Record<string, string>)['x-goog-api-key'],
      'google-long-lived-secret'
    )
    assert.equal(String(capturedInit?.body).includes('google-long-lived-secret'), false)
    assert.equal(secret.value, 'auth_tokens/google-short-lived')
    assert.equal(secret.transport, 'gemini-live-websocket')
    assert.equal(
      secret.realtimeEndpoint,
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained'
    )
  })

  void test('uses the Velar account route without requesting a provider API key', async () => {
    let requestCount = 0
    const cloudSecret: RealtimeAudioClientSecret = {
      provider: 'openai',
      transport: 'openai-webrtc',
      value: 'ek_legacy_cloud_response',
      expiresAt: 123,
      realtimeEndpoint: 'https://api.openai.com/v1/realtime/calls',
      model: 'server-selected',
      voice: 'server-selected',
      reasoningEffort: 'low',
    }
    let forwardedSdp = ''
    const { service } = createFixture({
      provider: 'velar',
      velarClient: {
        createRealtimeAudioClientSecret: async () => {
          requestCount += 1
          return cloudSecret
        },
        createRealtimeAudioWebRtcCall: async (request) => {
          forwardedSdp = request.sdp
          return { sdp: 'v=0\r\no=cloud-answer\r\n' }
        },
      },
    })

    assert.deepEqual(await service.createClientSecret(), {
      ...cloudSecret,
      provider: 'velar',
      transport: 'velar-openai-webrtc',
      value: 'velar-managed',
      realtimeEndpoint: 'velar://realtime/calls',
      voice: 'marin',
    })
    assert.equal(requestCount, 1)
    assert.deepEqual(await service.createWebRtcCall({ sdp: 'v=0\r\no=desktop-offer' }), {
      sdp: 'v=0\r\no=cloud-answer\r\n',
    })
    assert.equal(forwardedSdp, 'v=0\r\no=desktop-offer\r\n')
  })

  void test('refuses to mint a client secret while realtime voice is disabled', async () => {
    const { service, credentialStore } = createFixture({ enabled: false, provider: 'openai' })
    credentialStore.apiKeys.openai = 'sk-long-lived-secret'

    await assert.rejects(service.createClientSecret(), /启用哈基米实时语音/u)
  })

  void test('rejects settings and credentials while the desktop pet mod is inactive', async () => {
    const { service } = createFixture({ available: false })

    await assert.rejects(service.getSettings(), /桌面宠物 Mod 未启用/u)
    await assert.rejects(service.createClientSecret(), /桌面宠物 Mod 未启用/u)
  })
})

void describe('RealtimeAudioCredentialStore', () => {
  const tempPaths: string[] = []
  afterEach(async () => {
    await Promise.all(tempPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })))
  })

  function createSecureStorage(): SecureStorageAdapter {
    return {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(`encrypted:${[...value].reverse().join('')}`),
      decryptString: (encrypted) =>
        [...encrypted.toString().replace(/^encrypted:/u, '')].reverse().join(''),
    }
  }

  void test('persists provider keys independently through secure storage', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-realtime-test-'))
    tempPaths.push(directory)
    const statePath = join(directory, 'credential.bin')
    const secureStorage = createSecureStorage()
    const store = new RealtimeAudioCredentialStore({ statePath, secureStorage })

    await store.saveAPIKey('openai', 'sk-project-secret')
    await store.saveAPIKey('google', 'google-project-secret')
    await store.saveAPIKey('openai', '')

    const ciphertext = await readFile(statePath, 'utf8')
    assert.equal(ciphertext.includes('google-project-secret'), false)
    const restored = new RealtimeAudioCredentialStore({ statePath, secureStorage })
    assert.equal(await restored.loadAPIKey('openai'), '')
    assert.equal(await restored.loadAPIKey('google'), 'google-project-secret')
  })

  void test('does not resurrect a cleared key from the preserved legacy migration source', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-realtime-migration-test-'))
    tempPaths.push(directory)
    const statePath = join(directory, 'mod-data', 'credential.bin')
    const legacyStatePath = join(directory, 'credential.bin')
    const secureStorage = createSecureStorage()
    await writeFile(
      legacyStatePath,
      secureStorage.encryptString(
        JSON.stringify({ schemaVersion: 2, apiKeys: { openai: 'sk-legacy-secret' } })
      )
    )

    const migrated = new RealtimeAudioCredentialStore({
      statePath,
      legacyStatePath,
      secureStorage,
    })
    assert.equal(await migrated.loadAPIKey('openai'), 'sk-legacy-secret')
    await migrated.saveAPIKey('openai', '')

    const restored = new RealtimeAudioCredentialStore({
      statePath,
      legacyStatePath,
      secureStorage,
    })
    assert.equal(await restored.loadAPIKey('openai'), '')
    const legacyState = JSON.parse(
      secureStorage.decryptString(await readFile(legacyStatePath))
    ) as { apiKeys: { openai?: string } }
    assert.equal(legacyState.apiKeys.openai, 'sk-legacy-secret')
  })
})
