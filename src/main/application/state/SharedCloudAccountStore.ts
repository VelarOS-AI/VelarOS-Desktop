import { mkdir, readFile, rmdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

import type { CloudPasswordSession } from '@velaros/ipc'

import { isNull, Log, readErrnoCode, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { parseSharedCloudAccountRegistry } from '../../domain/rules/AccountCredentials'
import type {
  CloudOfflineRuntimeCache,
  SharedCloudAccountRegistry,
} from '../../domain/types/AccountTypes'
import type { SecureStorageApi } from '../../infrastructure/storage/FileSecureStorage'

import type { CloudAccountTokenStoreApi } from './CloudAccountTokenStore'

const RegistryFileName = 'account-sessions.local-v1.bin'
const MutationLockDirectoryName = '.account-sessions.lock'
const MutationLockTimeoutMs = 10_000
const MutationLockStaleMs = 2 * 60_000

/** 共享账号池的位置、产品身份与加密由组合根指定。 */
interface SharedCloudAccountStoreOptions {
  readonly productId: string
  readonly rootDir: string
  readonly secureStorage: SecureStorageApi
}

/** 同机账号复用与产品绑定；退出只撤销当前产品的绑定。 */
interface SharedCloudAccountStoreApi {
  getDeviceId(): Promise<string>
  load(): Promise<Nullable<CloudPasswordSession>>
  save(session: CloudPasswordSession): Promise<void>
  saveIfCurrent(session: CloudPasswordSession, expectedRefreshToken: string): Promise<boolean>
  clear(expectedSession?: CloudPasswordSession): Promise<Nullable<boolean>>
  loadOfflineRuntime(): Promise<Nullable<CloudOfflineRuntimeCache>>
  saveOfflineRuntime(runtime: CloudOfflineRuntimeCache): Promise<void>
  consumeOfflineActiveSeconds(seconds: number): Promise<void>
  loadProductAnalyticsLastAttemptAt(): Promise<Nullable<number>>
  saveProductAnalyticsLastAttemptAt(timestamp: number): Promise<void>
}

export class SharedCloudAccountStore implements SharedCloudAccountStoreApi {
  readonly #productId: string
  readonly #rootDir: string
  readonly #registryPath: string
  readonly #lockPath: string
  readonly #secureStorage: SecureStorageApi

  public constructor(
    private readonly local: CloudAccountTokenStoreApi,
    options: SharedCloudAccountStoreOptions
  ) {
    this.#productId = options.productId
    this.#rootDir = options.rootDir
    this.#registryPath = join(this.#rootDir, RegistryFileName)
    this.#lockPath = join(this.#rootDir, MutationLockDirectoryName)
    this.#secureStorage = options.secureStorage
  }

  public async getDeviceId(): Promise<string> {
    return (await this.#loadOrMigrate()).deviceId
  }

  public async load(): Promise<Nullable<CloudPasswordSession>> {
    return this.#mutate((registry) => {
      const binding = registry.productBindings[this.#productId]
      if (isNull(binding)) return { registry, value: null }
      if (binding && registry.sessions[binding])
        return { registry, value: registry.sessions[binding] }

      const fallbackAccountId = toNullable(
        registry.lastUsedAccountId && registry.sessions[registry.lastUsedAccountId]
          ? registry.lastUsedAccountId
          : Object.keys(registry.sessions)[0]
      )
      if (!fallbackAccountId) return { registry, value: null }
      return {
        registry: this.#withBinding(registry, fallbackAccountId),
        value: toNullable(registry.sessions[fallbackAccountId]),
      }
    })
  }

  public async save(session: CloudPasswordSession): Promise<void> {
    await this.#mutate((registry) => ({
      registry: {
        ...registry,
        sessions: { ...registry.sessions, [session.account.id]: session },
        productBindings: {
          ...registry.productBindings,
          [this.#productId]: session.account.id,
        },
        lastUsedAccountId: session.account.id,
        updatedAt: new Date().toISOString(),
      },
      value: undefined,
    }))
  }

  /** 续期只覆盖调用方读到的同一版 refresh token，避免跨产品竞争写回旧会话。 */
  public async saveIfCurrent(
    session: CloudPasswordSession,
    expectedRefreshToken: string
  ): Promise<boolean> {
    return this.#mutate((registry) => {
      const boundAccountId = registry.productBindings[this.#productId]
      const current = boundAccountId ? registry.sessions[boundAccountId] : null
      if (
        !current ||
        current.account.id !== session.account.id ||
        current.refreshToken !== expectedRefreshToken
      )
        return { registry, value: false }
      return {
        registry: {
          ...registry,
          sessions: { ...registry.sessions, [session.account.id]: session },
          productBindings: {
            ...registry.productBindings,
            [this.#productId]: session.account.id,
          },
          lastUsedAccountId: session.account.id,
          updatedAt: new Date().toISOString(),
        },
        value: true,
      }
    })
  }

  /** null 表示凭据已变更；true 表示清除后已无其他产品引用，可以注销服务端会话。 */
  public async clear(expectedSession?: CloudPasswordSession): Promise<Nullable<boolean>> {
    return this.#mutate<Nullable<boolean>>((registry) => {
      const accountId = registry.productBindings[this.#productId]
      const current = accountId ? registry.sessions[accountId] : null
      // 核对与删除必须共用跨进程写锁，避免旧请求清掉检查之后续期或换号的新会话。
      if (
        expectedSession &&
        (!current ||
          current.account.id !== expectedSession.account.id ||
          current.sessionFamilyId !== expectedSession.sessionFamilyId ||
          current.accessToken !== expectedSession.accessToken ||
          current.refreshToken !== expectedSession.refreshToken)
      )
        return { registry, value: null }
      const productBindings = { ...registry.productBindings, [this.#productId]: null }
      if (!accountId)
        return {
          registry: { ...registry, productBindings, updatedAt: new Date().toISOString() },
          value: false,
        }

      const sharedElsewhere = Object.entries(productBindings).some(
        ([productId, binding]) => productId !== this.#productId && binding === accountId
      )
      const sessions = { ...registry.sessions }
      if (!sharedElsewhere) delete sessions[accountId]
      return {
        registry: {
          ...registry,
          sessions,
          productBindings,
          lastUsedAccountId:
            registry.lastUsedAccountId === accountId && !sharedElsewhere
              ? toNullable(Object.keys(sessions)[0])
              : registry.lastUsedAccountId,
          updatedAt: new Date().toISOString(),
        },
        value: !sharedElsewhere,
      }
    })
  }

  public loadOfflineRuntime(): Promise<Nullable<CloudOfflineRuntimeCache>> {
    return this.local.loadOfflineRuntime()
  }

  public saveOfflineRuntime(runtime: CloudOfflineRuntimeCache): Promise<void> {
    return this.local.saveOfflineRuntime(runtime)
  }

  public consumeOfflineActiveSeconds(seconds: number): Promise<void> {
    return this.local.consumeOfflineActiveSeconds(seconds)
  }

  public loadProductAnalyticsLastAttemptAt(): Promise<Nullable<number>> {
    return this.local.loadProductAnalyticsLastAttemptAt()
  }

  public saveProductAnalyticsLastAttemptAt(timestamp: number): Promise<void> {
    return this.local.saveProductAnalyticsLastAttemptAt(timestamp)
  }

  async #loadOrMigrate(): Promise<SharedCloudAccountRegistry> {
    const existing = await this.#readRegistry()
    if (existing) return existing
    return this.#withLock(async () => {
      const raced = await this.#readRegistry()
      if (raced) return raced
      const created = await this.#createFromLocal()
      await this.#writeRegistry(created)
      return created
    })
  }

  async #mutate<T>(
    operation: (registry: SharedCloudAccountRegistry) => {
      readonly registry: SharedCloudAccountRegistry
      readonly value: T
    }
  ): Promise<T> {
    return this.#withLock(async () => {
      const registry = (await this.#readRegistry()) ?? (await this.#createFromLocal())
      const result = operation(registry)
      if (result.registry !== registry) await this.#writeRegistry(result.registry)
      return result.value
    })
  }

  async #createFromLocal(): Promise<SharedCloudAccountRegistry> {
    const deviceId = await this.local.getDeviceId()
    const legacySession = await this.local.load()
    return {
      schemaVersion: 1,
      deviceId,
      sessions: legacySession ? { [legacySession.account.id]: legacySession } : {},
      productBindings: legacySession ? { [this.#productId]: legacySession.account.id } : {},
      lastUsedAccountId: toNullable(legacySession?.account.id),
      updatedAt: new Date().toISOString(),
    }
  }

  #withBinding(
    registry: SharedCloudAccountRegistry,
    accountId: string
  ): SharedCloudAccountRegistry {
    return {
      ...registry,
      productBindings: { ...registry.productBindings, [this.#productId]: accountId },
      lastUsedAccountId: accountId,
      updatedAt: new Date().toISOString(),
    }
  }

  async #readRegistry(): Promise<Nullable<SharedCloudAccountRegistry>> {
    try {
      const encrypted = await readFile(this.#registryPath)
      const parsed: unknown = JSON.parse(this.#secureStorage.decryptString(encrypted))
      return parseSharedCloudAccountRegistry(parsed)
    } catch (error) {
      if (readErrnoCode(error) === 'ENOENT') return null
      throw new AppError('STORAGE', '读取 VelarOS 共享账号状态失败。', error)
    }
  }

  async #writeRegistry(registry: SharedCloudAccountRegistry): Promise<void> {
    await mkdir(this.#rootDir, { recursive: true, mode: 0o700 })
    const encrypted = this.#secureStorage.encryptString(JSON.stringify(registry))
    await writeFileAtomically(this.#registryPath, encrypted, { mode: 0o600 })
  }

  async #withLock<T>(operation: () => Promise<T>): Promise<T> {
    const deadline = Date.now() + MutationLockTimeoutMs
    await mkdir(this.#rootDir, { recursive: true, mode: 0o700 })
    while (true) {
      if (Date.now() >= deadline) {
        throw new AppError('STORAGE', 'VelarOS 共享账号状态正由另一个产品更新，请稍后重试。')
      }
      try {
        await mkdir(this.#lockPath)
        break
      } catch (error) {
        if (readErrnoCode(error) !== 'EEXIST') {
          throw error
        }
        try {
          const lockStat = await stat(this.#lockPath)
          if (Date.now() - lockStat.mtimeMs > MutationLockStaleMs) {
            await rmdir(this.#lockPath)
            continue
          }
        } catch (error) {
          if (readErrnoCode(error) !== 'ENOENT') throw error
        }
        await TimerScope.sleep(40, { label: 'shared-account-lock' })
      }
    }
    try {
      return await operation()
    } finally {
      await rmdir(this.#lockPath).catch((error: unknown) => {
        Log.tag('shared-cloud-account').warn('释放共享账号写入锁失败', error)
      })
    }
  }
}
