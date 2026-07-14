import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'

import { safeStorage } from 'electron'

import { AppError } from '@velaros/core/error'
import type {
  CloudAccountRuntimeResponse,
  CloudAccountSnapshot,
  CloudPasswordSession,
} from '@velaros/core/types'

import type { CloudAccountRuntimeLeaseStore } from '../../account/CloudAccountService'
import { storagePathService } from '../core/PathService'

interface PersistedRuntimeLease {
  schemaVersion: 1
  response: CloudAccountRuntimeResponse
  trustedKeyId: string
  trustedPublicKeySpki: string
  consumedActiveSeconds: number
  lastAccountedAt: string
}

const log = Log.tag('cloud-account-offline-lease')
const ClockSkewToleranceMs = 5 * 60_000

function canonicalValue(value: unknown): unknown {
  if (isArray(value)) return value.map(canonicalValue)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => !isUndefined(value[key]))
      .sort()
      .map((key) => [key, canonicalValue(value[key])])
  )
}

function canonicalize(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function snapshotDigest(snapshot: CloudAccountSnapshot): string {
  return createHash('sha256').update(canonicalize(snapshot), 'utf8').digest('base64url')
}

function finiteDate(value: string): Nullable<number> {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : null
}

function isPositiveSafeInteger(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value > 0
}

function assertRuntimeResponse(value: unknown): asserts value is CloudAccountRuntimeResponse {
  if (!isRecord(value) || !isRecord(value.snapshot) || !isRecord(value.offlineLease)) {
    throw new AppError('SECURITY', 'Cloud 离线授权响应格式无效。')
  }
  const snapshot = value.snapshot
  const lease = value.offlineLease
  const payload = lease.payload
  const attestation = lease.attestation
  if (
    !isRecord(snapshot.account) ||
    !isString(snapshot.account.id) ||
    !isRecord(snapshot.software) ||
    !isRecord(snapshot.features) ||
    !isRecord(snapshot.api) ||
    !isRecord(snapshot.links) ||
    !isString(snapshot.updatedAt) ||
    !isRecord(payload) ||
    payload.schemaVersion !== 1 ||
    payload.authorityId !== 'velaros-account-v1' ||
    !isString(payload.leaseId) ||
    !isString(payload.dataSourceId) ||
    !isString(payload.deploymentId) ||
    !isString(payload.accountId) ||
    !isString(payload.sessionFamilyId) ||
    !isString(payload.accountSnapshotDigest) ||
    !isString(payload.issuedAt) ||
    !isPositiveSafeInteger(payload.revalidateAfterActiveSeconds) ||
    !isPositiveSafeInteger(payload.maxOfflineActiveSeconds) ||
    !isString(payload.hardExpiresAt) ||
    !isRecord(attestation) ||
    attestation.algorithm !== 'ed25519' ||
    !isString(attestation.keyId) ||
    !isString(attestation.publicKeySpki) ||
    !isString(attestation.signature)
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权响应格式无效。')
  }
}

function verifyLease(
  response: CloudAccountRuntimeResponse,
  session: CloudPasswordSession,
  now: Date,
  trustedKey?: { keyId: string; publicKeySpki: string },
  expectedDataSourceId?: string
): void {
  assertRuntimeResponse(response)
  const { snapshot, offlineLease } = response
  const { payload, attestation } = offlineLease
  if (
    payload.accountId !== snapshot.account.id ||
    payload.accountId !== session.account.id ||
    (expectedDataSourceId && payload.dataSourceId !== expectedDataSourceId) ||
    (session.sessionFamilyId && payload.sessionFamilyId !== session.sessionFamilyId) ||
    payload.accountSnapshotDigest !== snapshotDigest(snapshot)
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权与当前账户快照不匹配。')
  }
  if (
    trustedKey &&
    (trustedKey.keyId !== attestation.keyId ||
      trustedKey.publicKeySpki !== attestation.publicKeySpki)
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权签名密钥不受信任。')
  }
  const issuedAt = finiteDate(payload.issuedAt)
  const hardExpiresAt = finiteDate(payload.hardExpiresAt)
  if (
    isNull(issuedAt) ||
    isNull(hardExpiresAt) ||
    issuedAt > now.getTime() + ClockSkewToleranceMs ||
    hardExpiresAt <= issuedAt
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权时间范围无效。')
  }
  let publicKey
  try {
    publicKey = createPublicKey({
      key: Buffer.from(attestation.publicKeySpki, 'base64'),
      format: 'der',
      type: 'spki',
    })
  } catch (error) {
    throw new AppError('SECURITY', 'Cloud 离线授权公钥无效。', error)
  }
  if (
    publicKey.asymmetricKeyType !== 'ed25519' ||
    !verify(
      null,
      Buffer.from(canonicalize(payload), 'utf8'),
      publicKey,
      Buffer.from(attestation.signature, 'base64url')
    )
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权签名校验失败。')
  }
}

function parsePersisted(value: unknown): PersistedRuntimeLease {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !isString(value.trustedKeyId) ||
    !isString(value.trustedPublicKeySpki) ||
    !Number.isSafeInteger(value.consumedActiveSeconds) ||
    Number(value.consumedActiveSeconds) < 0 ||
    !isString(value.lastAccountedAt)
  ) {
    throw new AppError('SECURITY', '本机 Cloud 离线授权记录格式无效。')
  }
  assertRuntimeResponse(value.response)
  return value as unknown as PersistedRuntimeLease
}

export class CloudAccountOfflineLeaseStore implements CloudAccountRuntimeLeaseStore {
  readonly #path = storagePathService.getCloudAccountRuntimeLeasePath()
  readonly #expectedDataSourceId?: string
  #mutationTail: Promise<void> = Promise.resolve()

  public constructor(expectedDataSourceId?: string) {
    this.#expectedDataSourceId = expectedDataSourceId
  }

  public async saveOnline(
    response: CloudAccountRuntimeResponse,
    session: CloudPasswordSession
  ): Promise<void> {
    verifyLease(response, session, new Date(), undefined, this.#expectedDataSourceId)
    await this.#mutate(async () => {
      if (!safeStorage.isEncryptionAvailable()) {
        log.warn('系统安全存储不可用，跳过持久化 Cloud 离线授权')
        return
      }
      const state: PersistedRuntimeLease = {
        schemaVersion: 1,
        response,
        trustedKeyId: response.offlineLease.attestation.keyId,
        trustedPublicKeySpki: response.offlineLease.attestation.publicKeySpki,
        consumedActiveSeconds: 0,
        lastAccountedAt: new Date().toISOString(),
      }
      await this.#write(state)
    })
  }

  public async loadUsable(session: CloudPasswordSession): Promise<Nullable<CloudAccountSnapshot>> {
    return this.#mutate(async () => {
      const state = await this.#read()
      if (!state) return null
      const now = new Date()
      try {
        verifyLease(
          state.response,
          session,
          now,
          {
            keyId: state.trustedKeyId,
            publicKeySpki: state.trustedPublicKeySpki,
          },
          this.#expectedDataSourceId
        )
        const lastAccountedAt = finiteDate(state.lastAccountedAt)
        const hardExpiresAt = finiteDate(state.response.offlineLease.payload.hardExpiresAt)
        if (
          isNull(lastAccountedAt) ||
          isNull(hardExpiresAt) ||
          now.getTime() + ClockSkewToleranceMs < lastAccountedAt ||
          now.getTime() >= hardExpiresAt
        ) {
          await this.#remove()
          return null
        }
        // 只有在线刷新失败后才会进入此路径。按实际流逝时间保守扣减预算：休眠和关机
        // 也可能消耗额度，但任何本地路径都不能延长 Cloud 签发的离线有效期。
        const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - lastAccountedAt) / 1_000))
        const consumedActiveSeconds = state.consumedActiveSeconds + elapsedSeconds
        if (consumedActiveSeconds > state.response.offlineLease.payload.maxOfflineActiveSeconds) {
          await this.#remove()
          return null
        }
        await this.#write({
          ...state,
          consumedActiveSeconds,
          lastAccountedAt: now.toISOString(),
        })
        return state.response.snapshot
      } catch (error) {
        log.warn('拒绝使用无效的 Cloud 离线授权', error)
        await this.#remove()
        return null
      }
    })
  }

  public async clear(): Promise<void> {
    await this.#mutate(() => this.#remove())
  }

  async #read(): Promise<Nullable<PersistedRuntimeLease>> {
    try {
      if (!safeStorage.isEncryptionAvailable()) return null
      const encrypted = await readFile(this.#path)
      return parsePersisted(JSON.parse(safeStorage.decryptString(encrypted)) as unknown)
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return null
      log.warn('读取本机 Cloud 离线授权失败', error)
      return null
    }
  }

  async #write(state: PersistedRuntimeLease): Promise<void> {
    if (!safeStorage.isEncryptionAvailable()) return
    const encrypted = safeStorage.encryptString(JSON.stringify(state))
    await writeFile(this.#path, encrypted, { mode: 0o600 })
  }

  async #remove(): Promise<void> {
    await rm(this.#path, { force: true })
  }

  async #mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#mutationTail.then(operation)
    this.#mutationTail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }
}
