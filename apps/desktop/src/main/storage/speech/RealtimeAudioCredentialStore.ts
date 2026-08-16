import { readFile, rm } from 'node:fs/promises'

import { isBlank, isEmpty, isObject, isPlainObject, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeFileAtomically } from '@velaros-ai/core/utils/FilePersistence'

import type { SystemDirectRealtimeAudioProviderId } from '@velaros/ipc'

import { storagePathService } from '../core/PathService'
import { electronSecureStorage, type SecureStorageAdapter } from '../core/SecureStorage'

interface RealtimeAudioCredentialStateV2 {
  schemaVersion: 2
  apiKeys: Partial<Record<SystemDirectRealtimeAudioProviderId, string>>
}

export interface RealtimeAudioCredentialStoreOptions {
  secureStorage?: SecureStorageAdapter
  statePath?: string
  legacyStatePath?: string
}

/**
 * 直连实时语音厂商的长期密钥存储。
 *
 * 密钥只在主进程解密；renderer 的设置页仅得到 apiKeyConfigured，WebRTC 只得到
 * 厂商生成的短期凭据。Velar 线路复用账户登录态，不进入此文件。
 */
export class RealtimeAudioCredentialStore {
  readonly #path: string
  readonly #legacyPath: Nullable<string>
  readonly #secureStorage: SecureStorageAdapter
  #cachedState: Nullable<RealtimeAudioCredentialStateV2> = null
  #mutationTail: Promise<void> = Promise.resolve()

  constructor(options: RealtimeAudioCredentialStoreOptions = {}) {
    this.#path = options.statePath ?? storagePathService.getRealtimeAudioCredentialPath()
    this.#legacyPath =
      options.legacyStatePath ??
      (options.statePath ? null : storagePathService.getLegacyRealtimeAudioCredentialPath())
    this.#secureStorage = options.secureStorage ?? electronSecureStorage
  }

  public async loadAPIKey(provider: SystemDirectRealtimeAudioProviderId): Promise<string> {
    if (this.#cachedState) return this.#cachedState.apiKeys[provider] ?? ''
    try {
      const encrypted = await this.#readEncryptedState()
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

  async #readEncryptedState(): Promise<Buffer> {
    try {
      return await readFile(this.#path)
    } catch (error) {
      if (!isObject(error) || (error as { code?: unknown }).code !== 'ENOENT') throw error
      if (!this.#legacyPath) throw error
      const legacy = await readFile(this.#legacyPath)
      // 密文无需解密重加密；原子复制到 Mod 数据区，旧文件保留供旧版本回滚。
      await writeFileAtomically(this.#path, legacy, { mode: 0o600 })
      return legacy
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
        const state: RealtimeAudioCredentialStateV2 = { schemaVersion: 2, apiKeys: {} }
        if (this.#legacyPath) {
          // 旧密文为回滚保留时，新 owner 必须留下显式空状态；删掉当前文件会让下次启动重新迁回旧 Key。
          await writeFileAtomically(this.#path, this.#encrypt(JSON.stringify(state)), {
            mode: 0o600,
          })
        } else {
          await rm(this.#path, { force: true })
        }
        this.#cachedState = state
        return
      }
      const state: RealtimeAudioCredentialStateV2 = { schemaVersion: 2, apiKeys }
      await writeFileAtomically(this.#path, this.#encrypt(JSON.stringify(state)), { mode: 0o600 })
      this.#cachedState = state
    })
    this.#mutationTail = operation.catch(
      () =>
        undefined /* arch-guard:silent-catch-ok 串行写队列链：真实 rejection 经 await operation 上报调用方，此处吞掉仅为不毒化队列 */
    )
    await operation
  }

  #readState(value: unknown): RealtimeAudioCredentialStateV2 {
    if (!isPlainObject(value)) throw new AppError('SECURITY', '实时语音凭据文件格式无效。')
    const storedKeys = value.apiKeys
    if (value.schemaVersion !== 2 || !isPlainObject(storedKeys)) {
      throw new AppError('SECURITY', '实时语音凭据文件版本无效。')
    }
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
