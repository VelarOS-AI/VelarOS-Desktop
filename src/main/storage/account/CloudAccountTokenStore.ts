import { readFile, rm, writeFile } from 'node:fs/promises'

import { safeStorage } from 'electron'

import { AppError } from '@velaros/core/error'
import type { CloudPasswordSession } from '@velaros/core/types'

import { storagePathService } from '../core/PathService'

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

  public async load(): Promise<Nullable<CloudPasswordSession>> {
    try {
      const encrypted = await readFile(this.#path)
      if (!safeStorage.isEncryptionAvailable()) return null
      const parsed: unknown = JSON.parse(safeStorage.decryptString(encrypted))
      return isCloudPasswordSession(parsed) ? parsed : null
    } catch (error) {
      if (isObject(error) && (error as { code?: unknown }).code === 'ENOENT') return null
      Log.tag('cloud-account').warn('读取本机 Cloud 登录会话失败', error)
      return null
    }
  }

  public async save(session: CloudPasswordSession): Promise<void> {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new AppError('UNAVAILABLE', '当前系统无法安全保存 VelarOS 登录状态。')
    }
    const encrypted = safeStorage.encryptString(JSON.stringify(session))
    await writeFile(this.#path, encrypted, { mode: 0o600 })
  }

  public async clear(): Promise<void> {
    await rm(this.#path, { force: true })
  }
}
