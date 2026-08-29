import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { userFacingError } from '@shared/errors/UserFacingError'

import { storagePathService } from './PathService'

/**
 * 安全存储端口。
 *
 * 凭据加密的窄接口，被账户会话 / 网页桥设备令牌 / 媒体与联网服务密钥共用。
 * 端口类型本体零 Electron；Desktop 默认后端把随机主密钥与密文放在应用私有数据目录，
 * 不访问 macOS Keychain、Windows DPAPI 或 Linux libsecret。
 */
export interface SecureStorageAdapter {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(encrypted: Buffer): string
}

const LocalCredentialPayloadPrefix = Buffer.from('VELAROS-LOCAL-CREDENTIAL-V1\0', 'utf8')
const LocalCredentialKeyBytes = 32
const LocalCredentialIvBytes = 12
const LocalCredentialAuthTagBytes = 16
const log = Log.tag('FileSecureStorage')

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === code
}

function readLocalCredentialKey(keyPath: string): Buffer {
  const key = readFileSync(keyPath)
  if (key.length !== LocalCredentialKeyBytes) {
    throw userFacingError('SECURITY', '本地凭据主密钥格式无效。', {
      key: 'errors.storage.credentialKeyInvalid',
    })
  }
  return key
}

function createLocalCredentialKey(keyPath: string): Buffer {
  mkdirSync(dirname(keyPath), { recursive: true })
  const key = randomBytes(LocalCredentialKeyBytes)
  let descriptor: Nullable<number> = null
  try {
    descriptor = openSync(keyPath, 'wx', 0o600)
    writeFileSync(descriptor, key)
    return key
  } catch (error) {
    if (isErrorCode(error, 'EEXIST')) return readLocalCredentialKey(keyPath)
    throw error
  } finally {
    if (descriptor !== null) closeSync(descriptor)
  }
}

/** 创建一个完全位于应用数据目录内、不会调用操作系统钥匙串的凭据加密后端。 */
export function createFileSecureStorage(keyPath: string | (() => string)): SecureStorageAdapter {
  let cachedKey: Nullable<Buffer> = null
  const resolveKeyPath = (): string => (typeof keyPath === 'function' ? keyPath() : keyPath)
  const loadKey = (): Buffer => {
    if (cachedKey) return cachedKey
    const resolvedKeyPath = resolveKeyPath()
    try {
      cachedKey = readLocalCredentialKey(resolvedKeyPath)
    } catch (error) {
      if (!isErrorCode(error, 'ENOENT')) throw error
      cachedKey = createLocalCredentialKey(resolvedKeyPath)
    }
    return cachedKey
  }

  return {
    isEncryptionAvailable: () => {
      try {
        loadKey()
        return true
      } catch (error) {
        log.warn('本地凭据加密不可用', { error: AppError.getMessage(error) })
        return false
      }
    },
    encryptString: (value) => {
      const iv = randomBytes(LocalCredentialIvBytes)
      const cipher = createCipheriv('aes-256-gcm', loadKey(), iv)
      cipher.setAAD(LocalCredentialPayloadPrefix)
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return Buffer.concat([LocalCredentialPayloadPrefix, iv, cipher.getAuthTag(), encrypted])
    },
    decryptString: (encrypted) => {
      const payloadOffset = LocalCredentialPayloadPrefix.length
      const minimumLength = payloadOffset + LocalCredentialIvBytes + LocalCredentialAuthTagBytes
      if (
        encrypted.length < minimumLength ||
        !encrypted.subarray(0, payloadOffset).equals(LocalCredentialPayloadPrefix)
      ) {
        throw userFacingError('SECURITY', '本地凭据密文格式无效。', {
          key: 'errors.storage.credentialPayloadInvalid',
        })
      }

      const iv = encrypted.subarray(payloadOffset, payloadOffset + LocalCredentialIvBytes)
      const authTagOffset = payloadOffset + LocalCredentialIvBytes
      const authTag = encrypted.subarray(authTagOffset, authTagOffset + LocalCredentialAuthTagBytes)
      const ciphertext = encrypted.subarray(authTagOffset + LocalCredentialAuthTagBytes)
      const decipher = createDecipheriv('aes-256-gcm', loadKey(), iv)
      decipher.setAAD(LocalCredentialPayloadPrefix)
      decipher.setAuthTag(authTag)
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    },
  }
}

/** Desktop 统一使用应用私有目录中的凭据后端，所有版本都不访问操作系统钥匙串。 */
export const appLocalSecureStorage = createFileSecureStorage(() =>
  storagePathService.getCredentialStorageKeyPath()
)
