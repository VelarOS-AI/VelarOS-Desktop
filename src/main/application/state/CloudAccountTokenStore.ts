import { readFile } from 'node:fs/promises'

import type { CloudPasswordSession } from '@velaros/ipc'

import { isObject } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { userFacingError } from '@shared/UserFacingError'

import { deriveCloudDeviceId, readCloudAccountState } from '../../domain/rules/AccountCredentials'
import type {
  CloudAccountLocalState,
  CloudOfflineRuntimeCache,
} from '../../domain/types/AccountTypes'
import type { SecureStorageApi } from '../../infrastructure/storage/FileSecureStorage'

/** 宿主注入凭据位置、加密后端和机器标识读取，不在存储内寻找全局实例。 */
interface CloudAccountTokenStoreOptions {
  readonly statePath: string
  readonly secureStorage: SecureStorageApi
  readonly readMachineIdentifier: () => Promise<Nullable<string>>
  readonly onCredentialStorageUnavailable?: (error: AppError) => void
}

/** 当前产品的设备身份、会话、离线额度和上报时间持久化。 */
export interface CloudAccountTokenStoreApi {
  getDeviceId(): Promise<string>
  load(): Promise<Nullable<CloudPasswordSession>>
  loadOfflineRuntime(): Promise<Nullable<CloudOfflineRuntimeCache>>
  save(session: CloudPasswordSession): Promise<void>
  saveOfflineRuntime(runtime: CloudOfflineRuntimeCache): Promise<void>
  consumeOfflineActiveSeconds(seconds: number): Promise<void>
  loadProductAnalyticsLastAttemptAt(): Promise<Nullable<number>>
  saveProductAnalyticsLastAttemptAt(timestamp: number): Promise<void>
  clear(): Promise<void>
}

export class CloudAccountTokenStore implements CloudAccountTokenStoreApi {
  readonly #path: string
  readonly #secureStorage: SecureStorageApi
  #mutationTail: Promise<void> = Promise.resolve()
  #stateLoad: Nullable<Promise<CloudAccountLocalState>> = null
  #stateCache: Nullable<CloudAccountLocalState> = null

  constructor(private readonly options: CloudAccountTokenStoreOptions) {
    this.#path = options.statePath
    this.#secureStorage = options.secureStorage
  }

  public async getDeviceId(): Promise<string> {
    return (await this.#loadState()).deviceId
  }

  public async load(): Promise<Nullable<CloudPasswordSession>> {
    return (await this.#loadState()).session
  }

  public async loadOfflineRuntime(): Promise<Nullable<CloudOfflineRuntimeCache>> {
    return (await this.#loadState()).offlineRuntime
  }

  async #loadState(): Promise<CloudAccountLocalState> {
    if (this.#stateCache) return this.#stateCache
    if (this.#stateLoad) return this.#stateLoad

    const operation = this.#loadOrCreateState()
    this.#stateLoad = operation
    try {
      const state = await operation
      this.#stateCache = state
      return state
    } finally {
      // 退出若被宿主或测试桩拦截，下一次调用仍要重新申请，不能缓存一次拒绝。
      if (this.#stateLoad === operation) this.#stateLoad = null
    }
  }

  async #loadOrCreateState(): Promise<CloudAccountLocalState> {
    try {
      const encrypted = await readFile(this.#path)
      const parsed: unknown = JSON.parse(this.#decrypt(encrypted, 'VelarOS 无法读取本地凭据状态。'))
      const current = readCloudAccountState(parsed)
      if (current) return current
      throw userFacingError('STORAGE', 'VelarOS Cloud 安全状态版本无效。', {
        key: 'errors.storage.cloudStateVersionInvalid',
      })
    } catch (error) {
      if (!isObject(error) || (error as { code?: unknown }).code !== 'ENOENT')
        throw error instanceof AppError
          ? error
          : new AppError('STORAGE', '读取本机 Cloud 安全状态失败。', error)
    }

    const state: CloudAccountLocalState = {
      schemaVersion: 3,
      deviceId:
        deriveCloudDeviceId(await this.options.readMachineIdentifier()) ?? crypto.randomUUID(),
      session: null,
      offlineRuntime: null,
      productAnalyticsLastAttemptAt: null,
    }
    await this.#persistState(state)
    return state
  }

  public async save(session: CloudPasswordSession): Promise<void> {
    await this.#mutate(async (state) => ({
      ...state,
      session,
      offlineRuntime:
        state.offlineRuntime?.snapshot.account.id === session.account.id
          ? state.offlineRuntime
          : null,
    }))
  }

  public async saveOfflineRuntime(runtime: CloudOfflineRuntimeCache): Promise<void> {
    await this.#mutate(async (state) => ({ ...state, offlineRuntime: runtime }))
  }

  public async consumeOfflineActiveSeconds(seconds: number): Promise<void> {
    if (!Number.isFinite(seconds) || seconds <= 0) return
    await this.#mutate(async (state) => {
      if (!state.offlineRuntime) return state
      return {
        ...state,
        offlineRuntime: {
          ...state.offlineRuntime,
          consumedActiveSeconds: Math.min(
            state.offlineRuntime.offlineLease.payload.maxOfflineActiveSeconds,
            state.offlineRuntime.consumedActiveSeconds + Math.floor(seconds)
          ),
        },
      }
    })
  }

  public async loadProductAnalyticsLastAttemptAt(): Promise<Nullable<number>> {
    const value = (await this.#loadState()).productAnalyticsLastAttemptAt
    if (!value) return null
    const timestamp = Date.parse(value)
    return Number.isFinite(timestamp) ? timestamp : null
  }

  public async saveProductAnalyticsLastAttemptAt(timestamp: number): Promise<void> {
    if (!Number.isFinite(timestamp) || timestamp < 0)
      throw new AppError('VALIDATION', '产品改进数据上传时间无效。')
    const value = new Date(timestamp).toISOString()
    await this.#mutate(async (state) => ({
      ...state,
      productAnalyticsLastAttemptAt: value,
    }))
  }

  public async clear(): Promise<void> {
    await this.#mutate(async (state) => ({
      ...state,
      session: null,
      offlineRuntime: null,
    }))
  }

  #decrypt(encrypted: Buffer, message: string): string {
    if (!this.#secureStorage.isEncryptionAvailable())
      throw this.#credentialStorageUnavailable(message)
    try {
      return this.#secureStorage.decryptString(encrypted)
    } catch (error) {
      throw this.#credentialStorageUnavailable(message, error)
    }
  }

  #encrypt(value: string, message: string): Buffer {
    if (!this.#secureStorage.isEncryptionAvailable())
      throw this.#credentialStorageUnavailable(message)
    try {
      return this.#secureStorage.encryptString(value)
    } catch (error) {
      throw this.#credentialStorageUnavailable(message, error)
    }
  }

  #credentialStorageUnavailable(message: string, cause?: unknown): AppError {
    const error = new AppError('STORAGE', message, cause)
    this.options.onCredentialStorageUnavailable?.(error)
    return error
  }

  async #mutate(
    mutation: (state: CloudAccountLocalState) => Promise<CloudAccountLocalState>
  ): Promise<void> {
    const operation = this.#mutationTail.then(async () => {
      const state = await mutation(await this.#loadState())
      await this.#persistState(state)
      this.#stateCache = state
    })
    this.#mutationTail = operation.then(
      () => undefined,
      () => undefined
    )
    return operation
  }

  async #persistState(state: CloudAccountLocalState): Promise<void> {
    const encrypted = this.#encrypt(JSON.stringify(state), 'VelarOS 无法保存本地凭据状态。')
    await writeFileAtomically(this.#path, encrypted, { mode: 0o600 })
  }
}
