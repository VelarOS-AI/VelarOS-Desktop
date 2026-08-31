import { mkdir, readFile, rmdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { isPlainObject, isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeFileAtomically } from '@velaros-ai/core/utils/FilePersistence'

import type { CloudPasswordSession } from '@velaros/ipc'

import type { CloudOfflineRuntimeCache } from '../../account/CloudOfflineRuntime'
import { createFileSecureStorage, type SecureStorageAdapter } from '../core/SecureStorage'
import { resolveVelarOSSharedAccountRoot } from '../core/VelarOSSharedResourceStore'
import type { CloudAccountTokenStore } from './CloudAccountTokenStore'

const DesktopProductId = 'velaros.desktop'
const RegistryFileName = 'account-sessions.local-v1.bin'
const CredentialKeyFileName = 'credential-storage.key'
const MutationLockDirectoryName = '.account-sessions.lock'
const MutationLockTimeoutMs = 10_000
const MutationLockStaleMs = 2 * 60_000

interface SharedCloudAccountRegistry {
  readonly schemaVersion: 1
  readonly deviceId: string
  readonly sessions: Readonly<Record<string, CloudPasswordSession>>
  readonly productBindings: Readonly<Record<string, string | null>>
  readonly lastUsedAccountId: string | null
  readonly updatedAt: string
}

interface SharedCloudAccountStoreOptions {
  readonly productId?: string
  readonly rootDir?: string
  readonly secureStorage?: SecureStorageAdapter
}

/**
 * Desktop 对 VelarOS 产品族共享账号池的产品绑定适配器。
 *
 * 共享的是可复用会话，`productBindings` 仍按产品分开：Desktop 与 Workbench 可以选同一账号，
 * 也可以各自切换。密钥是共享目录里的随机文件密钥，不调用系统钥匙串或密码弹窗。
 */
export class SharedCloudAccountStore {
  readonly #productId: string
  readonly #rootDir: string
  readonly #registryPath: string
  readonly #lockPath: string
  readonly #secureStorage: SecureStorageAdapter

  public constructor(
    private readonly local: CloudAccountTokenStore,
    options: SharedCloudAccountStoreOptions = {}
  ) {
    this.#productId = options.productId?.trim() || DesktopProductId
    this.#rootDir = options.rootDir ?? resolveVelarOSSharedAccountRoot()
    this.#registryPath = join(this.#rootDir, RegistryFileName)
    this.#lockPath = join(this.#rootDir, MutationLockDirectoryName)
    this.#secureStorage = options.secureStorage
      ?? createFileSecureStorage(join(this.#rootDir, CredentialKeyFileName))
  }

  public async getDeviceId(): Promise<string> {
    return (await this.#loadOrMigrate()).deviceId
  }

  public async load(): Promise<Nullable<CloudPasswordSession>> {
    return this.#mutate((registry) => {
      const binding = registry.productBindings[this.#productId]
      if (binding === null) return { registry, value: null }
      if (binding && registry.sessions[binding]) {
        return { registry, value: registry.sessions[binding] }
      }

      const fallbackAccountId =
        (registry.lastUsedAccountId && registry.sessions[registry.lastUsedAccountId]
          ? registry.lastUsedAccountId
          : Object.keys(registry.sessions)[0]) ?? null
      if (!fallbackAccountId) return { registry, value: null }
      return {
        registry: this.#withBinding(registry, fallbackAccountId),
        value: registry.sessions[fallbackAccountId] ?? null,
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
        !current
        || current.account.id !== session.account.id
        || current.refreshToken !== expectedRefreshToken
      ) {
        return { registry, value: false }
      }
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

  /** 返回 true 表示已无其他产品引用此会话，调用方可以同步注销服务端会话。 */
  public async clear(): Promise<boolean> {
    return this.#mutate((registry) => {
      const accountId = registry.productBindings[this.#productId]
      const productBindings = { ...registry.productBindings, [this.#productId]: null }
      if (!accountId) {
        return {
          registry: { ...registry, productBindings, updatedAt: new Date().toISOString() },
          value: false,
        }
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
              ? Object.keys(sessions)[0] ?? null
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
      const deviceId = await this.local.getDeviceId()
      const legacySession = await this.local.load()
      const created: SharedCloudAccountRegistry = {
        schemaVersion: 1,
        deviceId,
        sessions: legacySession ? { [legacySession.account.id]: legacySession } : {},
        productBindings: legacySession
          ? { [this.#productId]: legacySession.account.id }
          : {},
        lastUsedAccountId: legacySession?.account.id ?? null,
        updatedAt: new Date().toISOString(),
      }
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
      const registry = (await this.#readRegistry()) ?? await this.#createFromLocal()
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
      lastUsedAccountId: legacySession?.account.id ?? null,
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
      return this.#parseRegistry(parsed)
    } catch (error) {
      if (error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw new AppError('STORAGE', '读取 VelarOS 共享账号状态失败。', error)
    }
  }

  async #writeRegistry(registry: SharedCloudAccountRegistry): Promise<void> {
    await mkdir(this.#rootDir, { recursive: true, mode: 0o700 })
    const encrypted = this.#secureStorage.encryptString(JSON.stringify(registry))
    await writeFileAtomically(this.#registryPath, encrypted, { mode: 0o600 })
  }

  #parseRegistry(value: unknown): SharedCloudAccountRegistry {
    if (!isPlainObject(value) || value.schemaVersion !== 1 || !isString(value.deviceId)) {
      throw new AppError('SECURITY', 'VelarOS 共享账号状态格式无效。')
    }
    const sessions: Record<string, CloudPasswordSession> = {}
    if (isPlainObject(value.sessions)) {
      for (const [accountId, session] of Object.entries(value.sessions)) {
        if (this.#isSession(session) && session.account.id === accountId) sessions[accountId] = session
      }
    }
    const productBindings: Record<string, string | null> = {}
    if (isPlainObject(value.productBindings)) {
      for (const [productId, accountId] of Object.entries(value.productBindings)) {
        if (accountId === null || isString(accountId)) productBindings[productId] = accountId
      }
    }
    return {
      schemaVersion: 1,
      deviceId: value.deviceId,
      sessions,
      productBindings,
      lastUsedAccountId:
        isString(value.lastUsedAccountId) && sessions[value.lastUsedAccountId]
          ? value.lastUsedAccountId
          : null,
      updatedAt: isString(value.updatedAt) ? value.updatedAt : new Date(0).toISOString(),
    }
  }

  #isSession(value: unknown): value is CloudPasswordSession {
    if (!isPlainObject(value) || !isPlainObject(value.account)) return false
    return (
      isString(value.account.id)
      && isString(value.account.displayName)
      && isString(value.account.email)
      && isString(value.sessionFamilyId)
      && isString(value.accessToken)
      && isString(value.accessExpiresAt)
      && isString(value.refreshToken)
      && isString(value.refreshExpiresAt)
    )
  }

  async #withLock<T>(operation: () => Promise<T>): Promise<T> {
    const deadline = Date.now() + MutationLockTimeoutMs
    await mkdir(this.#rootDir, { recursive: true, mode: 0o700 })
    while (true) {
      try {
        await mkdir(this.#lockPath)
        break
      } catch (error) {
        if (!(error instanceof Error) || (error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw error
        }
        try {
          const lockStat = await stat(this.#lockPath)
          if (Date.now() - lockStat.mtimeMs > MutationLockStaleMs) {
            await rmdir(this.#lockPath)
            continue
          }
        } catch {
          continue
        }
        if (Date.now() >= deadline) {
          throw new AppError('STORAGE', 'VelarOS 共享账号状态正由另一个产品更新，请稍后重试。')
        }
        await new Promise((resolve) => setTimeout(resolve, 40))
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
