import { readFile, rm } from 'node:fs/promises'

import { safeStorage } from 'electron'

import { AppError } from '@velaros/core/error'
import type { CloudPasswordSession } from '@velaros/core/types'
import { writeFileAtomically } from '@velaros/core/utils/FilePersistence'

import type { CloudOfflineRuntimeCache } from '../../account/CloudOfflineRuntime'
import { storagePathService } from '../core/PathService'

interface CloudAccountLocalState {
  readonly schemaVersion: 2
  readonly session: Nullable<CloudPasswordSession>
  readonly offlineRuntime: Nullable<CloudOfflineRuntimeCache>
}

interface CloudAccountTokenStoreOptions {
  readonly onSecureStorageAccessRejected?: (error: AppError) => void
}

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
  readonly #path = storagePathService.getCloudAccountSessionPath()
  readonly #installationIdentityPath = storagePathService.getCloudInstallationIdentityPath()
  #mutationTail: Promise<void> = Promise.resolve()
  #deviceIdLoad: Nullable<Promise<string>> = null

  constructor(private readonly options: CloudAccountTokenStoreOptions = {}) {}

  public async getDeviceId(): Promise<string> {
    if (this.#deviceIdLoad) return this.#deviceIdLoad
    const operation = this.#loadOrCreateDeviceId()
    this.#deviceIdLoad = operation
    try {
      return await operation
    } catch (error) {
      // 退出若被宿主或测试桩拦截，下一次调用仍要重新申请，不能缓存一次拒绝到进程结束。
      if (this.#deviceIdLoad === operation) this.#deviceIdLoad = null
      throw error
    }
  }

  public async load(): Promise<Nullable<CloudPasswordSession>> {
    return (await this.#readState()).session
  }

  public async loadOfflineRuntime(): Promise<Nullable<CloudOfflineRuntimeCache>> {
    return (await this.#readState()).offlineRuntime
  }

  async #readState(): Promise<CloudAccountLocalState> {
    try {
      const encrypted = await readFile(this.#path)
      const parsed: unknown = JSON.parse(
        this.#decrypt(encrypted, 'VelarOS 无法读取钥匙串中的登录状态。')
      )
      if (isCloudPasswordSession(parsed))
        return { schemaVersion: 2, session: parsed, offlineRuntime: null }
      if (!isObject(parsed)) return this.#emptyState()
      const envelope = parsed as Record<string, unknown>
      if (envelope.schemaVersion !== 2) return this.#emptyState()
      return {
        schemaVersion: 2,
        session: isCloudPasswordSession(envelope.session) ? envelope.session : null,
        offlineRuntime: this.#isOfflineRuntime(envelope.offlineRuntime)
          ? envelope.offlineRuntime
          : null,
      }
    } catch (error) {
      if (isObject(error) && (error as { code?: unknown }).code === 'ENOENT')
        return this.#emptyState()
      if (error instanceof AppError && error.code === 'SECURE_STORAGE_ACCESS_REJECTED') throw error
      Log.tag('cloud-account').warn('读取本机 Cloud 登录会话失败', error)
      return this.#emptyState()
    }
  }

  public async save(session: CloudPasswordSession): Promise<void> {
    await this.#mutate(async (state) => ({
      schemaVersion: 2,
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
    await this.#mutationTail
    await rm(this.#path, { force: true })
  }

  async #loadOrCreateDeviceId(): Promise<string> {
    try {
      const encrypted = await readFile(this.#installationIdentityPath)
      const deviceId = this.#decrypt(encrypted, 'VelarOS 无法读取钥匙串中的设备身份。')
        .trim()
        .toLowerCase()
      if (!this.#isDeviceId(deviceId)) throw new AppError('SECURITY', 'VelarOS 设备身份文件无效。')
      return deviceId
    } catch (error) {
      if (!isObject(error) || (error as { code?: unknown }).code !== 'ENOENT') throw error
    }

    const deviceId = crypto.randomUUID()
    await writeFileAtomically(
      this.#installationIdentityPath,
      this.#encrypt(deviceId, 'VelarOS 无法在钥匙串中创建设备身份。'),
      { mode: 0o600 }
    )
    return deviceId
  }

  #decrypt(encrypted: Buffer, message: string): string {
    if (!safeStorage.isEncryptionAvailable()) throw this.#secureStorageAccessRejected(message)
    try {
      return safeStorage.decryptString(encrypted)
    } catch (error) {
      throw this.#secureStorageAccessRejected(message, error)
    }
  }

  #encrypt(value: string, message: string): Buffer {
    if (!safeStorage.isEncryptionAvailable()) throw this.#secureStorageAccessRejected(message)
    try {
      return safeStorage.encryptString(value)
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
      const state = await mutation(await this.#readState())
      await this.#writeState(state)
    })
    this.#mutationTail = operation.then(
      () => undefined,
      () => undefined
    )
    return operation
  }

  async #writeState(state: CloudAccountLocalState): Promise<void> {
    const encrypted = this.#encrypt(JSON.stringify(state), 'VelarOS 无法把登录状态保存到钥匙串。')
    await writeFileAtomically(this.#path, encrypted, { mode: 0o600 })
  }

  #emptyState(): CloudAccountLocalState {
    return { schemaVersion: 2, session: null, offlineRuntime: null }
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
