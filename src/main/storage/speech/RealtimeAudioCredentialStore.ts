import { readFile, rm } from 'node:fs/promises'

import electron from 'electron'

import { isBlank, isEmpty, isObject, isString } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type { SystemDirectRealtimeAudioProviderId } from '@velaros/core/types'
import { writeFileAtomically } from '@velaros/core/utils/FilePersistence'

import type { CloudSecureStorageAdapter } from '../account/CloudAccountTokenStore'
import { storagePathService } from '../core/PathService'

interface RealtimeAudioCredentialStateV2 {
  schemaVersion: 2
  apiKeys: Partial<Record<SystemDirectRealtimeAudioProviderId, string>>
}

export interface RealtimeAudioCredentialStoreOptions {
  secureStorage?: CloudSecureStorageAdapter
  statePath?: string
}

const electronSafeStorage = (electron as unknown as { safeStorage: CloudSecureStorageAdapter })
  .safeStorage

/**
 * 直连实时语音厂商的长期密钥存储。
 *
 * 密钥只在主进程解密；renderer 的设置页仅得到 apiKeyConfigured，WebRTC 只得到
 * 厂商生成的短期凭据。Velar 线路复用账户登录态，不进入此文件。
 */
export class RealtimeAudioCredentialStore {
  readonly #path: string
  readonly #secureStorage: CloudSecureStorageAdapter
  #cachedState: Nullable<RealtimeAudioCredentialStateV2> = null
  #mutationTail: Promise<void> = Promise.resolve()

  constructor(options: RealtimeAudioCredentialStoreOptions = {}) {
    this.#path = options.statePath ?? storagePathService.getRealtimeAudioCredentialPath()
    this.#secureStorage = options.secureStorage ?? electronSafeStorage
  }

  public async loadAPIKey(provider: SystemDirectRealtimeAudioProviderId): Promise<string> {
    if (this.#cachedState) return this.#cachedState.apiKeys[provider] ?? ''
    try {
      const encrypted = await readFile(this.#path)
      const parsed: unknown = JSON.parse(this.#decrypt(encrypted))
      const state = this.#readState(parsed)
      this.#cachedState = state
      return state.apiKeys[provider] ?? ''
    } catch (error) {
      if (isObject(error) && (error as { code?: unknown }).code === 'ENOENT') {
        this.#cachedState = { schemaVersion: 2, apiKeys: {} }
        return ''
      }
      if (error instanceof AppError) throw error
      throw new AppError('SECURITY', 'VelarOS 无法读取实时语音 API Key。', error)
    }
  }

  public async saveAPIKey(
    provider: SystemDirectRealtimeAudioProviderId,
    value: string
  ): Promise<void> {
    const apiKey = value.trim()
    const operation = this.#mutationTail.then(async () => {
      await this.loadAPIKey(provider)
      const apiKeys = { ...this.#cachedState?.apiKeys }
      if (isBlank(apiKey)) delete apiKeys[provider]
      else apiKeys[provider] = apiKey

      if (isEmpty(Object.keys(apiKeys))) {
        await rm(this.#path, { force: true })
        this.#cachedState = { schemaVersion: 2, apiKeys: {} }
        return
      }
      const state: RealtimeAudioCredentialStateV2 = { schemaVersion: 2, apiKeys }
      await writeFileAtomically(this.#path, this.#encrypt(JSON.stringify(state)), { mode: 0o600 })
      this.#cachedState = state
    })
    this.#mutationTail = operation.catch(() => undefined)
    await operation
  }

  #readState(value: unknown): RealtimeAudioCredentialStateV2 {
    if (!isObject(value)) throw new AppError('SECURITY', '实时语音凭据文件格式无效。')
    const record = value as Record<string, unknown>
    if (record.schemaVersion !== 2 || !isObject(record.apiKeys)) {
      throw new AppError('SECURITY', '实时语音凭据文件版本无效。')
    }
    const storedKeys = record.apiKeys as Record<string, unknown>
    return {
      schemaVersion: 2,
      apiKeys: {
        ...(isString(storedKeys.openai) ? { openai: storedKeys.openai.trim() } : {}),
        ...(isString(storedKeys.google) ? { google: storedKeys.google.trim() } : {}),
      },
    }
  }

  #decrypt(encrypted: Buffer): string {
    this.#assertEncryptionAvailable()
    try {
      return this.#secureStorage.decryptString(encrypted)
    } catch (error) {
      throw new AppError('SECURE_STORAGE_ACCESS_REJECTED', '无法解锁实时语音 API Key。', error)
    }
  }

  #encrypt(value: string): Buffer {
    this.#assertEncryptionAvailable()
    try {
      return this.#secureStorage.encryptString(value)
    } catch (error) {
      throw new AppError('SECURE_STORAGE_ACCESS_REJECTED', '无法安全保存实时语音 API Key。', error)
    }
  }

  #assertEncryptionAvailable(): void {
    if (!this.#secureStorage.isEncryptionAvailable()) {
      throw new AppError('SECURE_STORAGE_ACCESS_REJECTED', '当前系统安全存储不可用。')
    }
  }
}
