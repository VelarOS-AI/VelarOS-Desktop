import { readFile, rm } from 'node:fs/promises'

import electron from 'electron'

import { AppError } from '@velaros/core/error'
import type { CloudPasswordSession } from '@velaros/core/types'
import { writeFileAtomically } from '@velaros/core/utils/FilePersistence'

import type { CloudOfflineRuntimeCache } from '../../account/CloudOfflineRuntime'
import { storagePathService } from '../core/PathService'

interface CloudAccountLocalState {
  readonly schemaVersion: 3
  readonly deviceId: string
  readonly session: Nullable<CloudPasswordSession>
  readonly offlineRuntime: Nullable<CloudOfflineRuntimeCache>
}

interface LegacyCloudAccountLocalState {
  readonly session: Nullable<CloudPasswordSession>
  readonly offlineRuntime: Nullable<CloudOfflineRuntimeCache>
}

export interface CloudSecureStorageAdapter {
  isEncryptionAvailable(): boolean
  decryptString(encrypted: Buffer): string
  encryptString(value: string): Buffer
}

export interface CloudAccountTokenStoreOptions {
  readonly onSecureStorageAccessRejected?: (error: AppError) => void
  readonly secureStorage?: CloudSecureStorageAdapter
  readonly statePath?: string
  readonly legacyInstallationIdentityPath?: string
}

const electronSafeStorage = (electron as unknown as { safeStorage: CloudSecureStorageAdapter })
  .safeStorage

function isCloudPasswordSession(value: unknown): value is CloudPasswordSession {
  if (!isObject(value)) return false
  const record = value as Record<string, unknown>
  if (!isObject(record.account)) return false
  const account = record.account as Record<string, unknown>
  return (
    isString(account.id) &&
    isString(account.displayName) &&
    isString(account.email) &&
    isString(record.accessToken) &&
    isString(record.accessExpiresAt) &&
    isString(record.refreshToken) &&
    isString(record.refreshExpiresAt)
  )
}

export class CloudAccountTokenStore {
  readonly #path: string
  readonly #legacyInstallationIdentityPath: string
  readonly #secureStorage: CloudSecureStorageAdapter
  #mutationTail: Promise<void> = Promise.resolve()
  #stateLoad: Nullable<Promise<CloudAccountLocalState>> = null
  #stateCache: Nullable<CloudAccountLocalState> = null

  constructor(private readonly options: CloudAccountTokenStoreOptions = {}) {
    this.#path = options.statePath ?? storagePathService.getCloudAccountSessionPath()
    this.#legacyInstallationIdentityPath =
      options.legacyInstallationIdentityPath ??
      storagePathService.getCloudInstallationIdentityPath()
    this.#secureStorage = options.secureStorage ?? electronSafeStorage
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
    let legacyState: LegacyCloudAccountLocalState = this.#emptyLegacyState()
    try {
      const encrypted = await readFile(this.#path)
      const parsed: unknown = JSON.parse(
        this.#decrypt(encrypted, 'VelarOS 无法读取钥匙串中的安全状态。')
      )
      const current = this.#readCurrentState(parsed)
      if (current) return current
      legacyState = this.#readLegacyState(parsed)
    } catch (error) {
      if (!isObject(error) || (error as { code?: unknown }).code !== 'ENOENT') {
        if (error instanceof AppError) throw error
        Log.tag('cloud-account').warn('读取本机 Cloud 安全状态失败', error)
      }
    }

    const state: CloudAccountLocalState = {
      schemaVersion: 3,
      deviceId: await this.#loadOrCreateLegacyDeviceId(),
      ...legacyState,
    }
    await this.#persistState(state)
    await rm(this.#legacyInstallationIdentityPath, { force: true })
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

  public async clear(): Promise<void> {
    await this.#mutate(async (state) => ({
      ...state,
      session: null,
      offlineRuntime: null,
    }))
  }

  async #loadOrCreateLegacyDeviceId(): Promise<string> {
    try {
      const encrypted = await readFile(this.#legacyInstallationIdentityPath)
      const deviceId = this.#decrypt(encrypted, 'VelarOS 无法读取钥匙串中的设备身份。')
        .trim()
        .toLowerCase()
      if (!this.#isDeviceId(deviceId)) throw new AppError('SECURITY', 'VelarOS 设备身份文件无效。')
      return deviceId
    } catch (error) {
      if (!isObject(error) || (error as { code?: unknown }).code !== 'ENOENT') throw error
    }

    return crypto.randomUUID()
  }

  #decrypt(encrypted: Buffer, message: string): string {
    if (!this.#secureStorage.isEncryptionAvailable())
      throw this.#secureStorageAccessRejected(message)
    try {
      return this.#secureStorage.decryptString(encrypted)
    } catch (error) {
      throw this.#secureStorageAccessRejected(message, error)
    }
  }

  #encrypt(value: string, message: string): Buffer {
    if (!this.#secureStorage.isEncryptionAvailable())
      throw this.#secureStorageAccessRejected(message)
    try {
      return this.#secureStorage.encryptString(value)
    } catch (error) {
      throw this.#secureStorageAccessRejected(message, error)
    }
  }

  #secureStorageAccessRejected(message: string, cause?: unknown): AppError {
    const error = new AppError('SECURE_STORAGE_ACCESS_REJECTED', message, cause)
    this.options.onSecureStorageAccessRejected?.(error)
    return error
  }

  #isDeviceId(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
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
    const encrypted = this.#encrypt(
      JSON.stringify(state),
      'VelarOS 无法把安全状态保存到钥匙串。'
    )
    await writeFileAtomically(this.#path, encrypted, { mode: 0o600 })
  }

  #readCurrentState(value: unknown): Nullable<CloudAccountLocalState> {
    if (!isObject(value)) return null
    const envelope = value as Record<string, unknown>
    if (envelope.schemaVersion !== 3) return null
    if (!isString(envelope.deviceId) || !this.#isDeviceId(envelope.deviceId)) {
      throw new AppError('SECURITY', 'VelarOS 设备身份文件无效。')
    }
    return {
      schemaVersion: 3,
      deviceId: envelope.deviceId.trim().toLowerCase(),
      session: isCloudPasswordSession(envelope.session) ? envelope.session : null,
      offlineRuntime: this.#isOfflineRuntime(envelope.offlineRuntime)
        ? envelope.offlineRuntime
        : null,
    }
  }

  #readLegacyState(value: unknown): LegacyCloudAccountLocalState {
    if (isCloudPasswordSession(value)) return { session: value, offlineRuntime: null }
    if (!isObject(value)) return this.#emptyLegacyState()
    const envelope = value as Record<string, unknown>
    if (envelope.schemaVersion !== 2) return this.#emptyLegacyState()
    return {
      session: isCloudPasswordSession(envelope.session) ? envelope.session : null,
      offlineRuntime: this.#isOfflineRuntime(envelope.offlineRuntime)
        ? envelope.offlineRuntime
        : null,
    }
  }

  #emptyLegacyState(): LegacyCloudAccountLocalState {
    return { session: null, offlineRuntime: null }
  }

  #isOfflineRuntime(value: unknown): value is CloudOfflineRuntimeCache {
    if (!isObject(value)) return false
    const runtime = value as Record<string, unknown>
    if (!isObject(runtime.snapshot) || !isObject(runtime.offlineLease)) return false
    const trustedLeaseKey = runtime.trustedLeaseKey
    return (
      Number.isSafeInteger(runtime.consumedActiveSeconds) &&
      (runtime.consumedActiveSeconds as number) >= 0 &&
      isObject(trustedLeaseKey) &&
      isString((trustedLeaseKey as Record<string, unknown>).keyId) &&
      isString((trustedLeaseKey as Record<string, unknown>).publicKeySpki) &&
      isString(runtime.cachedAt) &&
      isString(runtime.endpoint)
    )
  }
}
