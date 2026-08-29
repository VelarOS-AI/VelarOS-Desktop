import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

import { isObject, isPlainObject, isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeFileAtomically } from '@velaros-ai/core/utils/FilePersistence'

import type { CloudPasswordSession } from '@velaros/ipc'

import { userFacingError } from '@shared/errors/UserFacingError'

import type { CloudOfflineRuntimeCache } from '../../account/CloudOfflineRuntime'
import { storagePathService } from '../core/PathService'
import { appLocalSecureStorage, type SecureStorageAdapter } from '../core/SecureStorage'

interface CloudAccountLocalState {
  readonly schemaVersion: 3
  readonly deviceId: string
  readonly session: Nullable<CloudPasswordSession>
  readonly offlineRuntime: Nullable<CloudOfflineRuntimeCache>
  readonly productAnalyticsLastAttemptAt: Nullable<string>
}

interface CloudAccountTokenStoreOptions {
  readonly onCredentialStorageUnavailable?: (error: AppError) => void
  readonly secureStorage?: SecureStorageAdapter
  readonly statePath?: string
}

const execFileAsync = promisify(execFile)

/** 读取操作系统级机器标识；拿不到时返回 null（回退随机 UUID）。 */
async function readMachineIdentifier(): Promise<Nullable<string>> {
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync(
        '/usr/sbin/ioreg',
        ['-rd1', '-c', 'IOPlatformExpertDevice'],
        { timeout: 5_000 }
      )
      const match = /"IOPlatformUUID"\s*=\s*"([^"]+)"/u.exec(stdout)
      return match?.[1]?.trim() || null
    }
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync(
        'reg',
        ['query', String.raw`HKLM\SOFTWARE\Microsoft\Cryptography`, '/v', 'MachineGuid'],
        { timeout: 5_000 }
      )
      const match = /MachineGuid\s+REG_SZ\s+(\S+)/u.exec(stdout)
      return match?.[1]?.trim() || null
    }
    for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
      try {
        const value = (await readFile(path, 'utf8')).trim()
        if (value) return value
      } catch {
        // arch-guard:silent-catch-ok 逐个候选路径尝试，单个缺失属于正常情况。
      }
    }
    return null
  } catch (error) {
    Log.tag('cloud-account').warn('读取机器标识失败，设备身份将回退随机 UUID', error)
    return null
  }
}

/**
 * 把机器标识哈希成 UUIDv4 形状的稳定设备身份。
 *
 * 同一台机器卸载重装后仍派生出同一 deviceId，从而复用服务端同一个设备座位，
 * 不会把旧安装留下的座位越占越多。哈希后不含可还原的硬件信息。
 */
async function deriveMachineDeviceId(): Promise<Nullable<string>> {
  const machineId = await readMachineIdentifier()
  if (!machineId) return null
  const bytes = createHash('sha256')
    .update(`velaros-device-identity:${machineId.toLowerCase()}`)
    .digest()
    .subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function isCloudPasswordSession(value: unknown): value is CloudPasswordSession {
  if (!isPlainObject(value)) return false
  const account = value.account
  if (!isPlainObject(account)) return false
  return (
    isString(account.id) &&
    isString(account.displayName) &&
    isString(account.email) &&
    isString(value.accessToken) &&
    isString(value.accessExpiresAt) &&
    isString(value.refreshToken) &&
    isString(value.refreshExpiresAt)
  )
}

export class CloudAccountTokenStore {
  readonly #path: string
  readonly #secureStorage: SecureStorageAdapter
  #mutationTail: Promise<void> = Promise.resolve()
  #stateLoad: Nullable<Promise<CloudAccountLocalState>> = null
  #stateCache: Nullable<CloudAccountLocalState> = null

  constructor(private readonly options: CloudAccountTokenStoreOptions = {}) {
    this.#path = options.statePath ?? storagePathService.getCloudAccountSessionPath()
    this.#secureStorage = options.secureStorage ?? appLocalSecureStorage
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
      const current = this.#readCurrentState(parsed)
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
      deviceId: (await deriveMachineDeviceId()) ?? crypto.randomUUID(),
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
    const encrypted = this.#encrypt(JSON.stringify(state), 'VelarOS 无法保存本地凭据状态。')
    await writeFileAtomically(this.#path, encrypted, { mode: 0o600 })
  }

  #readCurrentState(value: unknown): Nullable<CloudAccountLocalState> {
    if (!isPlainObject(value)) return null
    if (value.schemaVersion !== 3) return null
    if (!isString(value.deviceId) || !this.#isDeviceId(value.deviceId)) {
      throw new AppError('SECURITY', 'VelarOS 设备身份文件无效。')
    }
    return {
      schemaVersion: 3,
      deviceId: value.deviceId.trim().toLowerCase(),
      session: isCloudPasswordSession(value.session) ? value.session : null,
      offlineRuntime: this.#isOfflineRuntime(value.offlineRuntime) ? value.offlineRuntime : null,
      productAnalyticsLastAttemptAt:
        isString(value.productAnalyticsLastAttemptAt) &&
        Number.isFinite(Date.parse(value.productAnalyticsLastAttemptAt))
          ? new Date(value.productAnalyticsLastAttemptAt).toISOString()
          : null,
    }
  }

  #isOfflineRuntime(value: unknown): value is CloudOfflineRuntimeCache {
    if (!isPlainObject(value)) return false
    if (!isPlainObject(value.snapshot) || !isPlainObject(value.offlineLease)) return false
    const trustedLeaseKey = value.trustedLeaseKey
    return (
      Number.isSafeInteger(value.consumedActiveSeconds) &&
      (value.consumedActiveSeconds as number) >= 0 &&
      isPlainObject(trustedLeaseKey) &&
      isString(trustedLeaseKey.keyId) &&
      isString(trustedLeaseKey.publicKeySpki) &&
      isString(value.cachedAt) &&
      isString(value.endpoint)
    )
  }
}
