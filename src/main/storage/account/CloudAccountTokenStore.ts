import { readFile, rename, rm, writeFile } from 'node:fs/promises'

import { safeStorage } from 'electron'

import { AppError } from '@velaros/core/error'
import type { CloudPasswordSession } from '@velaros/core/types'

import type { CloudOfflineRuntimeCache } from '../../account/CloudOfflineRuntime'
import { storagePathService } from '../core/PathService'

interface CloudAccountLocalState {
  readonly schemaVersion: 2
  readonly session: Nullable<CloudPasswordSession>
  readonly offlineRuntime: Nullable<CloudOfflineRuntimeCache>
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
  #mutationTail: Promise<void> = Promise.resolve()

  public async load(): Promise<Nullable<CloudPasswordSession>> {
    return (await this.#readState()).session
  }

  public async loadOfflineRuntime(): Promise<Nullable<CloudOfflineRuntimeCache>> {
    return (await this.#readState()).offlineRuntime
  }

  async #readState(): Promise<CloudAccountLocalState> {
    try {
      const encrypted = await readFile(this.#path)
      if (!safeStorage.isEncryptionAvailable()) return this.#emptyState()
      const parsed: unknown = JSON.parse(safeStorage.decryptString(encrypted))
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
    if (!safeStorage.isEncryptionAvailable()) {
      throw new AppError('UNAVAILABLE', '当前系统无法安全保存 VelarOS 登录状态。')
    }
    const encrypted = safeStorage.encryptString(JSON.stringify(state))
    const temporaryPath = `${this.#path}.${process.pid}.tmp`
    await writeFile(temporaryPath, encrypted, { mode: 0o600 })
    await rename(temporaryPath, this.#path)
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
